// E2E (T25, décision 0056) : sans adresse de l’intercommunalité, le bouton de
// la mairie est grisé et dit pourquoi ; l’intercommunalité saisit l’adresse
// dans sa console ; la mairie transmet (confirmation), la fiche affiche
// « Transmis le … à … », le filtre « Transmis » la retrouve, une 2ᵉ
// transmission se confirme. Axe, texte ≥ 12 px, cibles ≥ 24 px ; réseau coupé.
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
const T = uid(5951); const A = uid(5961); const B = uid(5962); const CAT = uid(5971); const S = uid(5981); const U = uid(5991);
const ADMINS = {
  commune: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  territoire: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
};
const ADRESSE = 'signalements@cc-transmise.essai.invalid';

let pool; let serveur; let navigateur; let base;
const mails = [];
async function nettoyer(c) {
  await c.query('DELETE FROM signalement WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM signalement_categorie WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
  await c.query('UPDATE territoire SET email_signalements = NULL WHERE id = $1', [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000595', 'CC Transmise', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99956', 'Transmet A', 'transmet-a', true, 'active'), ($2, $3, '99957', 'Transmet B', 'transmet-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'transmet-5991@essai.invalid', 'Admin transmet') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/transmet-a/', $1, $2, 'provisoire'), ('localhost', '/transmet-b/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, destinataires, ordre) VALUES ($1, $2, $3, 'Voirie', '{}', 1)`, [CAT, T, A]);
    await c.query(`INSERT INTO signalement (id, territoire_id, commune_id, categorie_id, description, contact)
                   VALUES ($1, $2, $3, $4, 'Panneau tombé sur la route communautaire', 'habitant@essai.invalid')`, [S, T, A, CAT]);
  });
  pool = creerPool(url);
  // L’admin dépend de l’adresse : /transmet-a/ = mairie, /transmet-b/ = intercommunalité.
  serveur = construireApp({
    pool, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerMail: async (m) => { mails.push(m); }, envoyerPush: null,
    authentifier: async (req) => (req.originalUrl.startsWith('/transmet-b/') ? ADMINS.territoire : ADMINS.commune),
  }).listen(0);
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

async function mesurer(page) {
  const m = await page.evaluate(() => ({
    petitTexte: [...document.querySelectorAll('main *')].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30)),
    petitesCibles: [...document.querySelectorAll('main a, main button, main select, main textarea, main input:not([type=checkbox]):not([type=radio]), main summary')]
      .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.outerHTML.slice(0, 80)),
  }));
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);
}

test('mairie sans adresse : bouton grisé ; l’intercommunalité saisit l’adresse ; la mairie transmet', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const mairie = await contexte.newPage();
  await mairie.goto(`${base}/transmet-a/admin#onglet-signalements`);
  const sig = mairie.locator('#onglet-signalements');
  await sig.locator('summary', { hasText: 'Transmettre à CC Transmise' }).click();
  const b = sig.getByRole('button', { name: 'Transmettre à CC Transmise' });
  assert.ok(await b.isDisabled(), 'grisé sans adresse');
  await sig.getByText('L’intercommunalité n’a pas indiqué d’adresse', { exact: false }).waitFor();
  await mesurer(mairie);

  const ic = await contexte.newPage();
  await ic.goto(`${base}/transmet-b/admin`);
  await ic.getByRole('tab', { name: 'Communes' }).click();
  const communes = ic.locator('#onglet-communes');
  await communes.getByRole('heading', { name: 'Signalements transmis par les mairies' }).waitFor();
  assert.ok(await communes.getByRole('button', { name: 'Enregistrer l’adresse' }).isDisabled(), 'grisé sans modification');
  await communes.getByLabel('Adresse e-mail').fill(ADRESSE);
  await communes.getByRole('button', { name: 'Enregistrer l’adresse' }).click();
  await ic.getByText('Adresse enregistrée.').waitFor();
  assert.equal(await communes.getByLabel('Adresse e-mail').inputValue(), ADRESSE);
  await mesurer(ic);

  await mairie.reload();
  await sig.locator('summary', { hasText: 'Transmettre à CC Transmise' }).click();
  await sig.getByText(`Un e-mail part à ${ADRESSE}`, { exact: false }).waitFor();
  assert.equal(await sig.getByLabel('Réponse à l’habitant (il la reçoit)').last().inputValue(), 'Votre signalement relève de CC Transmise : nous le lui avons transmis.');
  await sig.getByLabel('Message à l’intercommunalité (facultatif)').fill('Compétence voirie communautaire.');
  const questions = [];
  mairie.on('dialog', (d) => { questions.push(d.message()); d.accept(); });
  await sig.getByRole('button', { name: 'Transmettre à CC Transmise' }).click();
  await mairie.getByText('Signalement transmis à CC Transmise.').waitFor();
  assert.deepEqual(questions, [`Transmettre ce signalement à CC Transmise (${ADRESSE}) ?`]);
  assert.equal(mails.length, 1);
  assert.equal(mails[0].a, ADRESSE);
  assert.doesNotMatch(mails[0].texte, /habitant@essai\.invalid/);
  await sig.getByText(`à ${ADRESSE}`, { exact: false }).first().waitFor();
  assert.match(await sig.locator('li').first().innerText(), /Transmis le .+ à signalements@cc-transmise\.essai\.invalid/);
  assert.match(await sig.locator('li').first().innerText(), /En cours/);
  await mesurer(mairie);

  // Filtre « Transmis » ; 2ᵉ transmission : la question rappelle la première.
  // L’onglet se redessine : attendre que l’ancienne liste soit partie (sinon le
  // clic vise un bouton détaché pendant le rechargement, échec intermittent en CI).
  const ancienne = await sig.locator('ul.lignes').first().elementHandle();
  await sig.getByLabel('Afficher').selectOption('transmis');
  await mairie.waitForFunction((e) => !e.isConnected, ancienne);
  await sig.locator('li', { hasText: 'Panneau tombé' }).waitFor();
  await sig.locator('summary', { hasText: 'Transmettre à CC Transmise' }).click();
  await sig.getByRole('button', { name: 'Transmettre à CC Transmise' }).click();
  await mairie.getByText('Signalement transmis à CC Transmise.').waitFor();
  assert.match(questions[1], /^Ce signalement a déjà été transmis le .+ à signalements@cc-transmise\.essai\.invalid\. Le transmettre de nouveau/);
  assert.equal(mails.length, 2);
  await contexte.close();
});
