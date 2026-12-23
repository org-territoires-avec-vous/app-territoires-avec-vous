// E2E (décision 0037) : passer d’une commune à l’autre et suivre les
// actualités d’autres communes du territoire. Rien d’un autre territoire ;
// axe sans violation, texte ≥ 12 px, cibles ≥ 24 px.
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
const T = uid(6501); const T2 = uid(6502); const A = uid(6511); const B = uid(6512); const C = uid(6513);

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM publication WHERE territoire_id = ANY($1)', [[T, T2]]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = ANY($1)`, [[T, T2]]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000651', 'Val fictif', true), ($2, '999000652', 'Autre val fictif', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $4, '99651', 'Voisine A', 'voisine-a', true, 'active'), ($2, $4, '99652', 'Voisine B', 'voisine-b', true, 'active'),
                     ($3, $5, '99653', 'Lointaine C', 'lointaine-c', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, C, T, T2]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/voisine-a/', $1, $2, 'provisoire'), ('localhost', '/voisine-b/', $1, $3, 'provisoire'),
                     ('localhost', '/lointaine-c/', $4, $5, 'provisoire')`, [T, A, B, T2, C]);
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, statut, publie_le) VALUES
                     ($1, $2, 'commune', 'actualite', 'Brocante de B', 'Dimanche.', 'publiee', now()),
                     ($3, $4, 'commune', 'actualite', 'Annonce de C', 'X.', 'publiee', now())`, [T, B, T2, C]);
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

async function mesurer(page, zone) {
  const m = await page.evaluate((z) => ({
    petitTexte: [...document.querySelectorAll(`${z} *`)].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30)),
    petitesCibles: [...document.querySelectorAll(`${z} a, ${z} button, ${z} label`)].filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.outerHTML.slice(0, 80)),
  }), zone);
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
}

test('changer de commune, suivre une voisine, lire ses actualités', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/voisine-a/`);
  const bouton = page.getByRole('link', { name: 'Changer de commune' });
  // Moins haut à la demande du porteur (19 décembre 2026) ; cible ≥ 24 px (WCAG 2.5.8).
  assert.ok((await bouton.boundingBox()).height >= 24);
  await bouton.click();
  const zone = page.locator('#communes');
  await zone.getByRole('heading', { name: 'Communes de Val fictif' }).waitFor();
  assert.match(await zone.innerText(), /Voisine A\s*Vous êtes ici/);
  assert.equal(await zone.getByRole('link', { name: 'Voisine B' }).getAttribute('href'), '/voisine-b/');
  assert.equal(await zone.getByText('Lointaine C').count(), 0, 'autre territoire');
  await mesurer(page, '#communes');
  // La case « Suivre » reste sur la ligne du nom, même long, sur un petit téléphone.
  await page.setViewportSize({ width: 360, height: 800 });
  // Mesuré d’un seul coup : le panneau glisse à l’ouverture.
  for (const nom of ['Dry', 'Huisseau-sur-Mauves', 'Saint-Laurent-des-Bois']) {
    const m = await zone.locator('li:has(a.nom)').evaluate((li, n) => {
      const lien = li.querySelector('a.nom'); lien.textContent = n;
      const [l, a, b] = [li, lien, li.querySelector('label.suivre')].map((x) => x.getBoundingClientRect());
      return { ecart: Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2), chevauche: a.right > b.left, deborde: b.right > l.right };
    }, nom);
    assert.ok(m.ecart <= 1, `${nom} : même ligne (écart ${m.ecart})`);
    assert.deepEqual([m.chevauche, m.deborde], [false, false], nom);
  }
  await zone.locator('li a.nom').evaluate((a) => { a.textContent = 'Voisine B'; });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);

  // Avant de suivre : invitation à choisir.
  await page.goto(`${base}/voisine-a/#actualites`);
  await page.getByRole('tab', { name: 'Communes suivies' }).click();
  await page.locator('#panneau-suivies').getByText('Vous ne suivez aucune autre commune').waitFor();
  // Suivre B : ses actualités arrivent, avec son nom.
  await page.goto(`${base}/voisine-a/#communes`);
  await page.locator('#communes').getByRole('switch', { name: 'Suivre ses actualités' }).check();
  await page.getByText('Vous suivez Voisine B.').waitFor();
  await page.goto(`${base}/voisine-a/#actualites`);
  await page.getByRole('tab', { name: 'Communes suivies' }).click();
  const p = page.locator('#panneau-suivies');
  await p.getByRole('heading', { name: 'Brocante de B' }).waitFor();
  assert.match(await p.innerText(), /Voisine B/);
  assert.doesNotMatch(await p.innerText(), /Annonce de C/);
  await mesurer(page, '#panneau-suivies');

  // Passer à B : son application s’ouvre.
  await page.goto(`${base}/voisine-a/#communes`);
  await page.locator('#communes').getByRole('link', { name: 'Voisine B' }).click();
  await page.waitForURL(`${base}/voisine-b/`);
  assert.match(await page.locator('h1:visible').innerText(), /Voisine B/);
  await contexte.close();
});
