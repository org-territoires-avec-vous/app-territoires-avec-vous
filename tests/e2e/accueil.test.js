// E2E (T12, décision 0033) : accueil par rubriques, écrans et pages obligatoires, sur mobile (375 px) et au
// bureau (1280 px). Audit axe-core sans violation ; texte ≥ 12 px et cibles
// ≥ 24 px mesurés sur le rendu. Chromium réel, réseau externe coupé.
import { readFileSync } from 'node:fs';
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

// Accueil par rubriques (décision 0033) : les 9 tuiles par défaut, rangées sous
// leur rubrique dans l’ordre fixe ; deux tuiles par rangée. Au bureau, la mise en
// page de MAT les remplace (décision 0074, tests/e2e/bureau.test.js).
const RUBRIQUES = ['Démarches et services', 'Actualité et calendrier', 'Participez', 'Signalements et contacts', 'Associations et entreprises'];
test('accueil par rubriques sur mobile', opts, async () => {
  for (const largeur of LARGEURS.filter((l) => l < 1024)) {
    const { page, contexte } = await ouvrir('/grille-a/', largeur);
    const nav = page.getByRole('navigation', { name: 'Rubriques' });
    assert.equal(await nav.getByRole('link').count(), 16);
    assert.deepEqual(await nav.getByRole('heading', { level: 2 }).allInnerTexts(), RUBRIQUES.map((r) => r.toUpperCase()));
    assert.deepEqual(await page.locator('#rubrique-demarches + ul a .tuile-libelle').allInnerTexts(), ['MEL', 'Je viens d’emménager', 'Mon village', 'Services du territoire', 'Documents officiels', 'Objets trouvés']);
    const x = async (sel) => new Set(await page.locator(sel).evaluateAll((es) => es.map((e) => Math.round(e.getBoundingClientRect().x)))).size;
    assert.equal(await x('#rubrique-demarches + ul .tuile'), 2, `${largeur} px : tuiles par rangée`);
    assert.equal(await x('.rubrique'), 1, `${largeur} px : colonnes de rubriques`);
    // Toutes les tuiles à la même hauteur (porteur, 19 décembre 2026), mesurée sur le rendu.
    const hauteurs = new Set(await page.locator('nav .tuile').evaluateAll((es) => es.map((e) => Math.round(e.getBoundingClientRect().height))));
    assert.equal(hauteurs.size, 1, `${largeur} px : hauteurs ${await page.locator("nav .tuile").evaluateAll((es) => es.map((e) => `${e.innerText.replace(/\s+/g, " ")}=${Math.round(e.getBoundingClientRect().height)}`).join(" ; "))}`);
    assert.deepEqual(await page.locator('a[href$="#mairie"] .tuile-sous-titre').count(), 0, '« Contacter la mairie » sans sous-titre');
    await contexte.close();
  }
});

// Écrans : une tuile ouvre sa rubrique seule (l’accueil s’efface), « Retour à
// l’accueil » le rend et le focus revient sur la tuile. Axe et mesures sur l’écran ouvert.
test('une tuile ouvre son écran, le retour rend l’accueil', opts, async () => {
  for (const largeur of LARGEURS) {
    const { page, contexte } = await ouvrir('/grille-a/', largeur);
    const ou = `${largeur} px`;
    const ecran = page.locator('#mel');
    // Au bureau, MEL s’ouvre depuis le bandeau (« Parler à MEL », comme MAT).
    const ouvrirMel = largeur < 1024 ? page.locator('.rubriques a.tuile-mel') : page.locator('a.d-btn-sec[href="#mel"]');
    const accueil = page.locator(largeur < 1024 ? '.rubriques' : '.d-main-grid');
    assert.equal(await ecran.isVisible(), false, `${ou} : écran fermé au départ`);
    await ouvrirMel.click();
    await page.getByRole('heading', { name: 'Poser une question à MEL', level: 2 }).waitFor();
    assert.ok(await ecran.isVisible(), `${ou} : écran MEL ouvert`);
    assert.equal(await accueil.isVisible(), false, `${ou} : accueil effacé`);
    assert.equal(await page.locator('#meteo').isVisible(), false, `${ou} : un seul écran`);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Poser une question à MEL', `${ou} : focus sur le titre`);
    // Panneau plein écran, comme MAT (décision 0052) : fixe, modal, le reste de la page inerte.
    assert.deepEqual(await ecran.evaluate((e) => [getComputedStyle(e).position, e.getAttribute('role'), e.getAttribute('aria-modal'), document.querySelector('.entete').inert]),
      ['fixed', 'dialog', 'true', true], `${ou} : panneau modal`);
    await page.keyboard.press('Escape');
    await accueil.waitFor();
    assert.equal(await page.locator('.entete').evaluate((e) => e.inert), false, `${ou} : Échap ferme, page rendue`);
    await ouvrirMel.click();
    await page.getByRole('heading', { name: 'Poser une question à MEL', level: 2 }).waitFor();
    await page.evaluate(readFileSync(AXE, 'utf8'));
    const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
    assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), [], `${ou} : écran`);
    await page.getByRole('link', { name: 'Retour à l’accueil' }).click();
    await accueil.waitFor();
    assert.equal(await ecran.isVisible(), false, `${ou} : écran refermé`);
    assert.match(await page.evaluate(() => document.activeElement?.textContent), /MEL/, `${ou} : focus rendu au lien`);
    // Les cartes de l’essentiel ouvrent le même écran (aucun contenu en double).
    await page.locator('a[href="#meteo"]:visible').first().click();
    await page.locator('#meteo').waitFor();
    assert.ok(await page.locator('#meteo').isVisible(), `${ou} : carte Météo → écran Météo`);
    await contexte.close();
  }
});

test('fête du jour à côté de la date, calendrier national', opts, async () => {
  const { page, contexte } = await ouvrir('/grille-a/', 375);
  const { feteDuJour, libelleFete } = await import('../../public/fete-du-jour.js');
  assert.equal(await page.locator('#fete-du-jour').textContent(), libelleFete(feteDuJour(new Date())));
  assert.ok((await page.locator('#date-du-jour').innerText()).length > 5);
  await contexte.close();
});

test('pied de page, axe sans violation, texte ≥ 12 px, cibles ≥ 24 px', opts, async () => {
  for (const largeur of LARGEURS) {
    for (const p of PAGES) {
      const { page, contexte } = await ouvrir(`/grille-a/${p}`, largeur);
      const ou = `${largeur} px /${p}`;
      const pied = page.getByRole('contentinfo');
      for (const nom of ['Plan du site', 'Mentions légales', 'Données personnelles', 'Accessibilité : non conforme']) {
        assert.ok(await pied.getByRole('link', { name: nom }).isVisible(), `${ou} : « ${nom} » au pied de page`);
      }
      await page.evaluate(readFileSync(AXE, 'utf8'));
      const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
      assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), [], ou);
      const mesures = await page.evaluate(() => {
        const visibles = [...document.querySelectorAll('body *')].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
        const petitTexte = visibles.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30));
        const petitesCibles = [...document.querySelectorAll('a, button, input, [role="tab"]')].filter((e) => e.checkVisibility())
          .map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.height < 24 || r.width < 24).map(([e]) => e.textContent.trim().slice(0, 30));
        return { petitTexte, petitesCibles };
      });
      assert.deepEqual(mesures.petitTexte, [], `${ou} : texte < 12 px`);
      assert.deepEqual(mesures.petitesCibles, [], `${ou} : cible < 24 px de haut`);
      await contexte.close();
    }
  }
});
