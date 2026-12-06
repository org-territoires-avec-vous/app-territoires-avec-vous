// E2E (T18) : l’habitant pose une question à MEL depuis l’accueil ; règle
// nationale (FAQ de la plateforme) et arbre de la commune. Sans IA ici : une
// question inconnue reçoit « sans réponse » et le contact de la mairie.
// axe-core sans violation, cibles ≥ 24 px. Chromium réel, réseau externe coupé.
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
const T = uid(5601); const A = uid(5611);

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM mel_question WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM mel_arbre WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000561', 'Territoire fictif MEL', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99561', 'Question A', 'question-a', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/question-a/', $1, $2, 'provisoire')`, [T, A]);
    await c.query(`INSERT INTO mel_arbre (commune_id, territoire_id, arbre) VALUES ($1, $2, $3)`,
      [A, T, { noeuds: [{ titre: 'Mairie', enfants: [{ titre: 'Horaires de la mairie', reponse: 'Réponse fictive des horaires.' }] }] }]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, pool, ia: null }).listen(0);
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

test('poser une question à MEL depuis l’accueil', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 375, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/question-a/#mel`);
  const zone = page.locator('#mel');
  await zone.getByText('Questions fréquentes').waitFor();
  assert.match(await zone.innerText(), /Ne saisissez aucune donnée personnelle/);

  await page.addScriptTag({ path: AXE });
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => v.id), []);
  const petites = await zone.evaluate((z) => [...z.querySelectorAll('button, input, summary')]
    .filter((e) => e.getBoundingClientRect().height < 24).map((e) => e.id || e.textContent));
  assert.deepEqual(petites, []);

  await page.getByLabel('Votre question').fill('Comment refaire ma carte d’identité ?');
  await page.getByRole('button', { name: 'Demander à MEL' }).click();
  await zone.getByText(/station biométrique/).waitFor();
  assert.match(await zone.innerText(), /Question A/);

  await page.getByLabel('Votre question').fill('Quels sont les horaires de la mairie ?');
  await page.getByRole('button', { name: 'Demander à MEL' }).click();
  await zone.locator('.mel-reponse', { hasText: 'Réponse fictive des horaires.' }).waitFor();

  await page.getByLabel('Votre question').fill('Une question sans réponse connue ?');
  await page.getByRole('button', { name: 'Demander à MEL' }).click();
  await zone.getByText(/Je n’ai pas la réponse/).waitFor();
  assert.doesNotMatch(await zone.innerText(), /générée automatiquement/);
  await contexte.close();
});
