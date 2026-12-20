// E2E (T15, T16) : blocs « Météo et alertes » et « Déchetteries » de l’accueil. Une source en panne
// s’affiche « indisponible » ; plusieurs zones VigiEau ⇒ lien vers vigieau.gouv.fr.
// axe-core sans violation. Chromium réel, réseau externe coupé, sources simulées.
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
import { sourcesFictives } from '../fixtures/environnement.js';
import { NonConfiguree } from '../../lib/environnement.js';
import { metNorwayVersOpenMeteo } from '../../lib/met-norway.js';
import { MET } from '../fixtures/met-norway.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(5501); const A = uid(5511); const B = uid(5512); const C = uid(5513);
const sources = sourcesFictives({
  99551: { eau: () => ({ niveau: null, libelle: null, plusieurs_zones: true, lien: 'https://vigieau.gouv.fr' }) },
  99552: { prevision: new Error('HTTP 429'), vigilanceMat: new NonConfiguree('absente') },
  99553: { prevision: () => ({ donnees: metNorwayVersOpenMeteo(MET, '47.8', '1.8'), lu_le: new Date().toISOString(), stale: false }) },
});

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
  await c.query('DELETE FROM dechetterie WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000551', 'Territoire fictif météo', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, departement)
                   VALUES ($1, $2, '99551', 'Meteo A', 'meteo-a', true, 'active', 47.8, 1.8, '99'),
                          ($3, $2, '99552', 'Meteo B', 'meteo-b', true, 'active', 47.8, 1.8, '99'),
                          ($4, $2, '99553', 'Meteo C', 'meteo-c', true, 'active', 47.8, 1.8, '99') ON CONFLICT (id) DO NOTHING`, [A, T, B, C]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/meteo-a/', $1, $2, 'provisoire'), ('localhost', '/meteo-b/', $1, $3, 'provisoire'), ('localhost', '/meteo-c/', $1, $4, 'provisoire')`, [T, A, B, C]);
    // Déchetteries (T16) : jamais ouvertes (aucune plage) ⇒ « Fermée », quelle que soit l’heure du test.
    await c.query(`INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver, dechets_acceptes) VALUES
                     ($1, 'Site proche', 'Route proche', 47.81, 1.79, '[]', '[]', '04-01', '10-01', '{Végétaux}'),
                     ($1, 'Site lointain', 'Route lointaine', 48.5, 2.5, '[]', '[]', '04-01', '10-01', '{}')`, [T]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, pool, sourcesEnvironnement: sources }).listen(0);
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

test('fenêtre météo de MAT au point de la commune : vigilance, maintenant, air, eau ; axe ; texte ≥ 12 px', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 375, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/meteo-a/#meteo`);
  const zone = page.locator('#meteo');
  await zone.getByRole('heading', { name: /Eau$/ }).waitFor();
  await zone.locator('#meteo-detail').waitFor();
  const texte = await zone.innerText();
  assert.match(texte, /Météo — Meteo A/);
  assert.match(texte, /Vigilance orange/);
  assert.match(texte, /Département fictif \(99\)/);
  assert.match(texte, /orages/i);
  assert.doesNotMatch(texte, /à préciser/);
  assert.match(texte, /RESSENTI/i);
  assert.match(texte, /IQA 32/);
  // Carte « 💧 Eau » de MAT (décision 0069) : stations NOMMÉES, jamais « Loire » en dur.
  assert.match(texte, /Cumul pluie · 24h/);
  assert.match(texte, /Humidité\s+81\s%/);
  assert.match(texte, /Rivière fictive · Proche\s+1\.23\sm/);
  assert.match(texte, /relevé le 05\/12 à 10h00/);
  assert.match(texte, /Nappe · Nappe-Ville\s+75\s%\sHaut/);
  assert.match(texte, /Restrictions\s+🟠\sSelon votre adresse/);
  assert.match(texte, /Vigilance crues\s+🟡\sJaune/);
  assert.doesNotMatch(texte, /Loire/);
  assert.match(texte, /Risques connus sur la commune[\s\S]*Inondation/);
  // Plancher de 12 px de MAT mesuré sur le rendu (règle 8).
  const petits = await zone.evaluate((z) => [...z.querySelectorAll('*')]
    .filter((n) => [...n.childNodes].some((t) => t.nodeType === 3 && t.textContent.trim()) && n.getClientRects().length)
    .filter((n) => parseFloat(getComputedStyle(n).fontSize) < 12).map((n) => `${n.className}:${getComputedStyle(n).fontSize}`));
  assert.deepEqual(petits, []);
  assert.equal(await zone.getByRole('link', { name: /vigieau\.gouv\.fr/ }).getAttribute('href'), 'https://vigieau.gouv.fr');

  await page.evaluate(() => { location.hash = 'dechets'; });
  const dechets = page.locator('#dechets');
  await dechets.getByRole('heading', { name: 'Site proche' }).waitFor();
  const td = await dechets.innerText();
  assert.match(td, /Site proche\n+Fermée\n/);
  assert.match(td, /Route proche · à [\d,]+ km de la mairie/);
  assert.ok(td.indexOf('Site proche') < td.indexOf('Site lointain'), 'le plus proche d’abord');
  assert.doesNotMatch(td, /Végétaux/, 'les déchets acceptés iront au guide de tri');

  // Urbanisme (T17) : sources de la fiche hors ligne ⇒ zone indisponible, contact indisponible.
  await page.evaluate(() => { location.hash = 'urbanisme'; });
  const urba = page.locator('#urbanisme');
  await urba.getByRole('heading', { name: 'Urbanisme' }).waitFor();
  assert.match(await urba.innerText(), /Zone : Information indisponible pour l’instant\.[\s\S]*Contact de la mairie : Information indisponible/);

  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => v.id), []);
  await contexte.close();
});

test('Open-Meteo en panne (429) et vigilance non configurée : « indisponible », rien d’inventé', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 375, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/meteo-b/#meteo`);
  const zone = page.locator('#meteo');
  await zone.getByRole('heading', { name: /Eau$/ }).waitFor();
  const texte = await zone.innerText();
  assert.match(texte, /Météo\n+Information indisponible pour l’instant\./);
  // Sans prévision : la carte Eau reste, pluie et humidité en « – », jamais 0.
  assert.match(texte, /Cumul pluie · 24h\s+–/);
  assert.match(texte, /Humidité\s+–/);
  assert.match(texte, /Rivière fictive · Proche\s+1\.23\sm/);
  assert.doesNotMatch(texte, /°/, 'aucune température inventée');
  const r = await page.evaluate(() => fetch('api/meteo').then((x) => x.status));
  assert.equal(r, 503);
  await contexte.close();
});

test('repli MET Norway : la fenêtre de MAT s’affiche, source nommée, champs absents en « – »', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 375, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  await page.goto(`${base}/meteo-c/#meteo`);
  await page.locator('#meteo-detail').waitFor();
  const texte = await page.locator('#meteo').innerText();
  assert.match(texte, /MET Norway \(CC BY 4\.0\)/);
  assert.match(texte, /RESSENTI/i);
  assert.deepEqual(erreurs, []);
  await contexte.close();
});
