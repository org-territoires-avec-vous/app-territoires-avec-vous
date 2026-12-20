// E2E : « Mon village en 3D » (décision 0049) — la carte de MAT, montée à
// l’ouverture de l’écran Urbanisme avec les paramètres de la commune ; fiche
// d’une zone = règles saisies en base, rien d’inventé. Chromium réel, réseau
// externe coupé : le zonage du Géoportail ne répond pas, la carte le dit.
import { readFileSync } from 'node:fs';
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
const T = uid(6101); const T2 = uid(6102);
const A = uid(6111); const B = uid(6112); const C = uid(6113); const D = uid(6114);
const AXE = new URL('../../node_modules/axe-core/axe.min.js', import.meta.url).pathname;

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id IN ($1, $2)`, [T, T2]);
  await c.query('DELETE FROM plu_regle WHERE territoire_id IN ($1, $2)', [T, T2]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000610', 'Territoire carte', true), ($2, '999000611', 'Territoire voisin', true) ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
      ($1, $5, '99611', 'Cartia', 'cartia', true, 'active', 47.82, 1.80),
      ($2, $5, '99612', 'Sans-Point', 'sans-point', true, 'active', NULL, NULL),
      ($3, $5, '99613', 'Importée', 'importee-c3d', true, 'importee', 47.90, 1.70),
      ($4, $6, '99614', 'Voisine', 'voisine-c3d', true, 'active', 47.00, 1.00)
      ON CONFLICT (id) DO NOTHING`, [A, B, C, D, T, T2]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
      ('localhost', '/cartia/', $1, $2, 'provisoire'), ('localhost', '/sans-point/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query(`INSERT INTO plu_regle (territoire_id, commune_id, zone, regles, document_url, approuve_le) VALUES
      ($1, $2, 'UB', '[{"titre":"Ancienne","texte":"périmée"}]', 'https://exemple.test/ancien.pdf', '2020-01-01'),
      ($1, $2, 'UB', '[{"titre":"Hauteur","texte":"7 m à l’égout du toit"}]', 'https://exemple.test/plu.pdf', '2024-01-01')`, [T, A]);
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
  await page.goto(`${base}${chemin}#urbanisme`);
  return { page, contexte };
}
// Plein écran comme MAT : le bouton de l’écran Urbanisme ouvre le panneau.
async function ouvrirCarte(page) {
  await page.getByRole('button', { name: /Mon village en 3D/ }).click();
  await page.locator('#c3d-map').waitFor();
}

test('api : paramètres de la commune, communes du seul territoire (servies ou non), dernière règle par zone', opts, async () => {
  const cfg = await (await fetch(`${base}/cartia/api/carte3d`)).json();
  assert.equal(cfg.insee, '99611');
  assert.equal(cfg.latitude, 47.82);
  assert.equal(cfg.territoire, 'Territoire carte');
  assert.deepEqual(cfg.communes.map((c) => c.nom), ['Cartia', 'Importée', 'Sans-Point']);
  const r = await (await fetch(`${base}/cartia/api/plu/regles`)).json();
  assert.deepEqual(Object.keys(r.zones), ['UB']);
  assert.equal(r.zones.UB.regles[0].titre, 'Hauteur');
  assert.equal(r.zones.UB.document_url, 'https://exemple.test/plu.pdf');
  const r2 = await (await fetch(`${base}/sans-point/api/plu/regles`)).json();
  assert.deepEqual(r2.zones, {}, 'aucune règle d’une autre commune');
});

test('écran Urbanisme : la carte de MAT se monte, nomme la commune et le territoire', opts, async () => {
  const { page, contexte } = await ouvrir('/cartia/');
  assert.equal(await page.locator('#c3d-map').count(), 0, 'rien de chargé avant le clic');
  await ouvrirCarte(page);
  assert.match(await page.locator('#c3d-map').getAttribute('aria-label'), /de Cartia avec le zonage/);
  assert.equal(await page.locator('#c3d-terr-titre').textContent(), 'Les 3 communes — Territoire carte');
  await page.waitForFunction(() => typeof window.maplibregl === 'object' || /⚠️/.test(document.querySelector('#c3d-statut')?.textContent ?? ''));
  assert.ok(await page.locator('#c3d-statut').textContent(), 'un état est annoncé');
  // Plein écran (demande du porteur, comme le panneau de MAT) : toute la largeur, presque toute la hauteur.
  const cadre = await page.locator('.c3d-wrap').boundingBox();
  const vue = page.viewportSize();
  assert.ok(cadre.width >= vue.width - 1 && cadre.height >= vue.height - 90, `carte ${cadre.width} × ${cadre.height} pour ${vue.width} × ${vue.height}`);
  for (const b of await page.locator('.c3d-btn:visible').all()) {
    const r = await b.boundingBox();
    assert.ok(r.height >= 24, `bouton ${await b.innerText()} : ${r.height} px`);
  }
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document.querySelector('#carte3d'), { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => v.id), []);
  // Échap ferme le panneau et rend le focus au bouton.
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#carte3d').evaluate((d) => d.open), false);
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'ouvrir-carte3d');
  await contexte.close();
});

test('fiche d’une zone : règles saisies en base, et rien pour une zone non saisie', opts, async () => {
  const { page, contexte } = await ouvrir('/cartia/');
  assert.equal(await page.locator('#c3d-map').count(), 0, 'rien de chargé avant le clic');
  await ouvrirCarte(page);
  await page.waitForFunction(() => typeof window._c3dOuvrirFiche === 'function');
  await page.evaluate(() => window._c3dChargerRegles().then(() => window._c3dOuvrirFiche('UB', null)));
  const corps = page.locator('#c3d-fiche-corps');
  assert.match(await corps.innerText(), /Hauteur\s+7 m à l’égout du toit/);
  assert.doesNotMatch(await corps.innerText(), /périmée/);
  await page.evaluate(() => window._c3dOuvrirFiche('NX', null));
  assert.match(await corps.innerText(), /pas encore saisies/);
  await contexte.close();
});

test('commune sans point de mairie : pas de carte, le dire', opts, async () => {
  const { page, contexte } = await ouvrir('/sans-point/');
  await page.getByText('Mon village en 3D indisponible').waitFor();
  assert.equal(await page.locator('#c3d-map').count(), 0);
  await contexte.close();
});
