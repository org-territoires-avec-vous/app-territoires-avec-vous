// E2E (décision 0090) : la mairie règle qui reçoit quoi dans l’onglet
// Notifications ; le lien d’un e-mail ouvre la bonne fiche.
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

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(40801); const A = uid(40811); const U = uid(40841); const CAT = uid(40821); const I1 = uid(40831); const I2 = uid(40832);
let pool; let serveur; let navigateur; let base;

async function nettoyer(c) {
  for (const t of ['notification_destinataire', 'idee', 'signalement_categorie', 'commune_fiche', 'domaine']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
}
before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999040801', 'Notifications E2E', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '97981', 'Prévenue', 'prevenue', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'notif-40841@essai.invalid', 'Admin') ON CONFLICT (id) DO NOTHING`, [U]);
    await nettoyer(c);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/prevenue/', $1, $2, 'provisoire')`, [T, A]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, email) VALUES ($1, $2, 'mairie@essai.invalid')`, [A, T]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, ordre) VALUES ($1, $2, $3, 'Voirie', 1)`, [CAT, T, A]);
    await c.query(`INSERT INTO idee (id, territoire_id, commune_id, texte, categorie) VALUES ($1, $3, $4, 'Une première idée', 'autre'), ($2, $3, $4, 'Une seconde idée', 'autre')`, [I1, I2, T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, hotePlateforme: '127.0.0.1', envoyerMail: async () => {}, envoyerPush: null,
    authentifier: async () => ({ utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A }) }).listen(0);
  base = `http://localhost:${serveur.address().port}`;
  navigateur = await chromium.launch();
});
after(async () => {
  if (!url) return;
  await navigateur?.close();
  serveur?.closeAllConnections(); serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

test('régler les notifications, puis ouvrir une idée depuis un e-mail', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 844 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  await page.goto(`${base}/prevenue/admin#onglet-notifications`);
  const p = page.locator('#onglet-notifications');
  await p.getByText('mairie@essai.invalid reçoit ce que personne d’autre ne reçoit.').waitFor();
  const enregistrer = p.getByRole('button', { name: 'Enregistrer les notifications' });
  assert.ok(await enregistrer.isDisabled(), 'grisé sans modification');
  await p.getByRole('button', { name: 'Ajouter un destinataire' }).click();
  const d = p.locator('fieldset.destinataire');
  assert.ok(await d.getByLabel('Voirie').first().isChecked(), 'tout est coché au départ');
  await d.getByLabel('Adresse e-mail').fill('Agent@essai.invalid');
  await d.getByLabel('Idées', { exact: true }).selectOption('aucun');
  assert.ok(await d.getByRole('group', { name: 'Thèmes d’idées' }).isHidden(), 'rien à cibler sans e-mail');
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await enregistrer.click();
  await p.getByText('Notifications enregistrées.').waitFor();
  await page.reload();
  assert.equal(await d.getByLabel('Adresse e-mail').inputValue(), 'agent@essai.invalid');
  assert.equal(await d.getByLabel('Idées', { exact: true }).inputValue(), 'aucun');
  await d.getByRole('button', { name: 'Retirer agent@essai.invalid' }).click();
  await enregistrer.click();
  await p.getByText('Notifications enregistrées.').waitFor();
  assert.equal(await d.count(), 0);

  // Lien d’un e-mail : la bonne idée est dépliée.
  await page.goto('about:blank');
  await page.goto(`${base}/prevenue/admin#onglet-idees/${I1}`);
  await page.locator(`#onglet-idees li.visee[data-id="${I1}"] details[open]`).waitFor();
  assert.equal(await page.locator('#onglet-idees details[open]').count(), 1);
  await page.getByRole('button', { name: 'Régler les notifications' }).first().click();
  await p.getByRole('heading', { name: 'Notifications', exact: true }).waitFor();
  assert.deepEqual(erreurs, []);
  await contexte.close();
});
