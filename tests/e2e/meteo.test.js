// E2E (T15, T16) : blocs « Météo et alertes » et « Déchetteries » de l’accueil. Une source en panne
// s’affiche « indisponible » ; plusieurs zones VigiEau ⇒ lien vers vigieau.gouv.fr.
// axe-core sans violation. Chromium réel, réseau externe coupé, sources simulées.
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

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(5501); const A = uid(5511);
const sources = sourcesFictives({ 99551: {
  meteo: new Error('panne'),
  eau: () => ({ niveau: null, libelle: null, plusieurs_zones: true, lien: 'https://vigieau.gouv.fr' }),
} });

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
                   VALUES ($1, $2, '99551', 'Meteo A', 'meteo-a', true, 'active', 47.8, 1.8, '99') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/meteo-a/', $1, $2, 'provisoire')`, [T, A]);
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

test('météo en panne « indisponible », vigilance et eau affichées, axe sans violation', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 375, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/meteo-a/#meteo`);
  const zone = page.locator('#meteo');
  await zone.getByRole('heading', { name: 'Restrictions d’eau' }).waitFor();
  const texte = await zone.innerText();
  assert.match(texte, /Vigilance orange pour le département/);
  assert.match(texte, /orages : orange/);
  assert.match(texte, /Vigilance crues : jaune/);
  assert.match(texte, /Météo\n+Information indisponible pour l’instant\./);
  assert.doesNotMatch(texte, /0 °C/, 'aucune température inventée');
  assert.match(texte, /Inondation/);
  assert.equal(await zone.getByRole('link', { name: /vigieau\.gouv\.fr/ }).getAttribute('href'), 'https://vigieau.gouv.fr');

  await page.evaluate(() => { location.hash = 'dechets'; });
  const dechets = page.locator('#dechets');
  await dechets.getByRole('heading', { name: 'Site proche' }).waitFor();
  const td = await dechets.innerText();
  assert.match(td, /Site proche\n+Fermée · à [\d,]+ km de la mairie/);
  assert.ok(td.indexOf('Site proche') < td.indexOf('Site lointain'), 'le plus proche d’abord');
  assert.match(td, /Déchets acceptés : Végétaux/);

  // Urbanisme (T17) : sources de la fiche hors ligne ⇒ zone indisponible, contact indisponible.
  await page.evaluate(() => { location.hash = 'urbanisme'; });
  const urba = page.locator('#urbanisme');
  await urba.getByRole('heading', { name: 'Urbanisme' }).waitFor();
  assert.match(await urba.innerText(), /Zone : Information indisponible pour l’instant\.[\s\S]*Contact de la mairie : Information indisponible/);

  await page.addScriptTag({ path: AXE });
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => v.id), []);
  await contexte.close();
});
