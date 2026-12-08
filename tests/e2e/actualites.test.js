// E2E (T13) : deux onglets distincts « Ma commune » et celui du territoire (à
// son nom), navigation au clavier, bandeau selon le choix de la mairie.
// Chromium réel, réseau externe coupé.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { couperReseauExterne } from './reseau.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(5201); const A = uid(5211); const B = uid(5212);

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM publication WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM commune_preference WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000521', 'Territoire fictif E2E', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99521', 'Onglets A', 'onglets-a', true, 'active'), ($2, $3, '99522', 'Onglets B', 'onglets-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/onglets-a/', $1, $2, 'provisoire'), ('localhost', '/onglets-b/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, statut, publie_le) VALUES
                     ($1, $2, 'commune', 'actualite', 'Fête du village', 'Samedi.', 'publiee', now()),
                     ($1, NULL, 'territoire', 'actualite', 'Collecte des encombrants', 'Lundi.', 'publiee', now())`, [T, A]);
    await c.query(`INSERT INTO commune_preference (commune_id, territoire_id, bandeau_territoire) VALUES ($1, $2, false)`, [B, T]);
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

async function ouvrir(chemin) {
  const contexte = await navigateur.newContext();
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(base + chemin);
  await page.locator('#actualites').getByRole('tab', { name: 'Ma commune', includeHidden: true }).waitFor({ state: 'attached' });
  return { page, contexte };
}

test('deux onglets distincts, au nom du territoire, navigables au clavier', opts, async () => {
  const { page, contexte } = await ouvrir('/onglets-a/#actualites');
  const commune = page.locator('#actualites').getByRole('tab', { name: 'Ma commune' });
  const territoire = page.locator('#actualites').getByRole('tab', { name: 'Territoire fictif E2E' });
  assert.equal(await commune.getAttribute('aria-selected'), 'true');
  const panneau = page.locator('#panneau-commune');
  assert.match(await panneau.innerText(), /Fête du village/);
  assert.doesNotMatch(await panneau.innerText(), /Collecte des encombrants/, 'le territoire n’entre pas dans « Ma commune »');

  await commune.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await territoire.getAttribute('aria-selected'), 'true');
  assert.ok(await page.locator('#panneau-commune').isHidden());
  assert.match(await page.locator('#panneau-territoire').innerText(), /Collecte des encombrants/);
  assert.doesNotMatch(await page.locator('#panneau-territoire').innerText(), /Fête du village/);

  // Cibles d’au moins 24 px et texte d’au moins 12 px (seuils de MAT), mesurés sur le rendu.
  for (const b of [commune, territoire]) {
    const r = await b.boundingBox();
    assert.ok(r.height >= 24 && r.width >= 24, `cible ${r.width}×${r.height}`);
    assert.ok(parseFloat(await b.evaluate((x) => getComputedStyle(x).fontSize)) >= 12);
  }
  await contexte.close();
});

test('bandeau du territoire : affiché chez A, masqué chez B (choix de sa mairie)', opts, async () => {
  const a = await ouvrir('/onglets-a/');
  await a.page.locator('#bandeau-territoire:not([hidden])').waitFor();
  assert.match(await a.page.locator('#bandeau-territoire').innerText(), /Territoire fictif E2E[\s\S]*Collecte des encombrants/);
  await a.contexte.close();
  const b = await ouvrir('/onglets-b/');
  assert.ok(await b.page.locator('#bandeau-territoire').isHidden());
  await b.contexte.close();
});
