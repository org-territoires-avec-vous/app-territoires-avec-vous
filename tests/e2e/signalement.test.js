// E2E (T14) : l’habitant signale sans compte depuis l’accueil, puis retrouve
// son signalement et son statut au rechargement (jeton gardé sur l’appareil).
// axe-core sans violation, cibles ≥ 24 px. Chromium réel, réseau externe coupé.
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
const T = uid(5401); const A = uid(5411); const CAT = uid(5421);

let pool; let serveur; let navigateur; let base;
const mails = [];
async function nettoyer(c) {
  await c.query('DELETE FROM signalement WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM signalement_categorie WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000541', 'Territoire fictif signalement', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99541', 'Signale A', 'signale-a', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/signale-a/', $1, $2, 'provisoire')`, [T, A]);
    // Les catégories par défaut (décision 0044) cèdent la place à celle du test.
    await c.query('DELETE FROM signalement_categorie WHERE territoire_id = $1', [T]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, destinataires, ordre) VALUES ($1, $2, $3, 'Voirie', '{voirie@essai.invalid}', 1)`, [CAT, T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, pool, envoyerMail: async (m) => { mails.push(m); } }).listen(0);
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

test('signaler sans compte, puis suivre son signalement', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 375, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/signale-a/#signaler`);
  await page.getByRole('group', { name: 'Catégorie' }).waitFor();

  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} ${v.nodes.map((n) => n.target).join()}`), []);
  const petites = await page.locator('#signaler').evaluate((z) => [...z.querySelectorAll('button, select, textarea, input[type="text"], input[type="file"]')]
    .filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 24).map((e) => e.id || e.textContent));
  assert.deepEqual(petites, []);

  await page.getByRole('button', { name: 'Envoyer le signalement' }).click();
  assert.match(await page.locator('#signaler').innerText(), /Choisissez une catégorie/);
  await page.getByRole('group', { name: 'Catégorie' }).getByRole('button', { name: 'Voirie' }).click();
  await page.getByLabel('Description').fill('Nid-de-poule rue des Écoles');
  await page.getByRole('textbox', { name: /^Contact/ }).fill('habitant@essai.invalid');
  await page.getByRole('button', { name: 'Envoyer le signalement' }).click();
  await page.getByText('Signalement envoyé').waitFor();
  assert.equal(mails.length, 1);
  assert.match(mails[0].texte, /Nid-de-poule rue des Écoles/);

  await page.reload();
  await page.getByText('Mes signalements').waitFor();
  assert.match(await page.locator('#signaler').innerText(), /Voirie à Signale A : Reçu/);
  await contexte.close();
});
