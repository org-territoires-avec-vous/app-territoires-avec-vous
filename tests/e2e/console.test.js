// E2E (T19) : bouton d’anomalie de la console. La page concernée est
// préremplie, l’envoi part au super-admin ; axe-core sans violation, cibles
// ≥ 24 px. Chromium réel, réseau externe coupé, session simulée.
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
const T = uid(5701); const A = uid(5711); const U = uid(5741);
const ADMIN = { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A };

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM anomalie WHERE auteur_id = $1', [U]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000571', 'Territoire fictif console', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99571', 'Console A', 'console-anomalie', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'console-5741@essai.invalid', 'Admin console') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/console-anomalie/', $1, $2, 'provisoire')`, [T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, authentifier: async () => ADMIN, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerMail: async () => {} }).listen(0);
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

test('signaler une anomalie depuis la console', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 375, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/console-anomalie/admin#onglet-anomalie`);
  await page.getByRole('heading', { name: 'Signaler une anomalie' }).waitFor();
  assert.match(await page.getByLabel('Page concernée').inputValue(), /\/console-anomalie\/admin/);
  assert.ok(await page.getByLabel('Capture d’écran (facultative)').isVisible(), 'capture proposée dans un espace communal');

  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => v.id), []);
  const petites = await page.evaluate(() => [...document.querySelectorAll('button, input, select, textarea')]
    .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.id || e.textContent));
  assert.deepEqual(petites, []);

  await page.getByLabel('Type').selectOption('amelioration');
  await page.getByLabel('Description').fill('Pouvoir trier les signalements par date');
  await page.getByRole('button', { name: 'Envoyer au super-admin' }).click();
  await page.getByText('l’anomalie est transmise').waitFor();
  const enBase = await enSuperAdmin(url, (c) => c.query('SELECT type, commune_id, description FROM anomalie WHERE auteur_id = $1', [U]).then((r) => r.rows));
  assert.deepEqual(enBase, [{ type: 'amelioration', commune_id: A, description: 'Pouvoir trier les signalements par date' }]);
  await contexte.close();
});
