// E2E (T12) : accueil 3 × 3 et pages obligatoires, sur mobile (375 px) et au
// bureau (1280 px). Audit axe-core sans violation ; texte ≥ 16 px et cibles
// ≥ 44 px mesurés sur le rendu. Chromium réel, réseau externe coupé.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { couperReseauExterne } from './reseau.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(5301); const A = uid(5311);
const LARGEURS = [375, 1280];
const PAGES = ['', 'plan-du-site', 'mentions-legales', 'donnees-personnelles', 'accessibilite'];

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000531', 'Territoire fictif accueil', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99531', 'Grille A', 'grille-a', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/grille-a/', $1, $2, 'provisoire')`, [T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, pool }).listen(0);
  base = `http://localhost:${serveur.address().port}`;
  navigateur = await chromium.launch();
});

after(async () => {
  if (!url) return;
  await navigateur?.close();
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

async function ouvrir(chemin, largeur) {
  const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(base + chemin);
  await page.waitForLoadState('networkidle');
  return { page, contexte };
}

test('grille 3 × 3 sur mobile et au bureau', opts, async () => {
  for (const largeur of LARGEURS) {
    const { page, contexte } = await ouvrir('/grille-a/', largeur);
    const tuiles = page.locator('nav.grille a');
    assert.equal(await tuiles.count(), 9);
    const boites = await tuiles.evaluateAll((as) => as.map((a) => a.getBoundingClientRect()).map((r) => ({ x: Math.round(r.x), y: Math.round(r.y) })));
    assert.equal(new Set(boites.map((b) => b.x)).size, 3, `${largeur} px : 3 colonnes`);
    assert.equal(new Set(boites.map((b) => b.y)).size, 3, `${largeur} px : 3 lignes`);
    await contexte.close();
  }
});

test('pied de page, axe sans violation, texte ≥ 16 px, cibles ≥ 44 px', opts, async () => {
  for (const largeur of LARGEURS) {
    for (const p of PAGES) {
      const { page, contexte } = await ouvrir(`/grille-a/${p}`, largeur);
      const ou = `${largeur} px /${p}`;
      const pied = page.getByRole('contentinfo');
      for (const nom of ['Plan du site', 'Mentions légales', 'Données personnelles', 'Déclaration d’accessibilité']) {
        assert.ok(await pied.getByRole('link', { name: nom }).isVisible(), `${ou} : « ${nom} » au pied de page`);
      }
      await page.addScriptTag({ path: AXE });
      const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
      assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), [], ou);
      const mesures = await page.evaluate(() => {
        const visibles = [...document.querySelectorAll('body *')].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
        const petitTexte = visibles.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.textContent.trim().slice(0, 30));
        const petitesCibles = [...document.querySelectorAll('a, button, input, [role="tab"]')].filter((e) => e.checkVisibility())
          .map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.height < 44 || r.width < 24).map(([e]) => e.textContent.trim().slice(0, 30));
        return { petitTexte, petitesCibles };
      });
      assert.deepEqual(mesures.petitTexte, [], `${ou} : texte < 16 px`);
      assert.deepEqual(mesures.petitesCibles, [], `${ou} : cible < 44 px de haut`);
      await contexte.close();
    }
  }
});
