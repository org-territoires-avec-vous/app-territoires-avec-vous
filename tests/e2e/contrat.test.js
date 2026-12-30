// E2E (décision 0095) : la mairie lit et accepte son contrat, au téléphone.
// Chromium réel, réseau externe coupé, session simulée.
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
const T = uid(12301); const A = uid(12311); const U = uid(12391);
// Une preuve ne se supprime pas : exploitant neuf à chaque passage.
Object.assign(process.env, { EXPLOITANT_NOM: `Exploitant ${Date.now()}`, EXPLOITANT_ADRESSE: '1 rue, Essai', EXPLOITANT_REPRESENTANT: 'Camille Essai', EXPLOITANT_SIREN: '' });
let pool; let serveur; let navigateur; let base;

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999123001', 'CC Contrat E2E', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '98231', 'Signature A', 'signature-a', true, 'en_arrivee') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'signature-12391@essai.invalid', 'Camille Essai') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query('DELETE FROM arrivee_etape WHERE territoire_id = $1', [T]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/signature-a/', $1, $2, 'provisoire')`, [T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, authentifier: async () => ({ utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A }),
    sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerMail: async () => {},
  }).listen(0);
  base = `http://localhost:${serveur.address().port}/signature-a/`;
  navigateur = await chromium.launch();
});
after(async () => {
  if (opts.skip) return;
  await navigateur?.close();
  serveur?.closeAllConnections(); serveur?.close();
  await pool?.fermer();
});

async function mesurer(page) {
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} ${v.nodes[0].html}`), []);
  const defauts = await page.evaluate(() => [
    ...[...document.querySelectorAll('button, input, select, a')].filter((e) => e.checkVisibility() && !e.matches('[type=checkbox]') && e.getBoundingClientRect().height < 24).map((e) => `cible ${e.outerHTML.slice(0, 80)}`),
    ...[...document.querySelectorAll('main *')].filter((e) => e.checkVisibility() && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => `texte ${e.outerHTML.slice(0, 80)}`),
    ...(document.documentElement.scrollWidth > window.innerWidth ? ['la page défile en largeur'] : []),
  ]);
  assert.deepEqual(defauts, []);
}

test('lire, reporter, puis accepter le contrat', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 844 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}admin`);
  await page.getByRole('heading', { name: 'Contrat de sous-traitance de données personnelles' }).waitFor();
  assert.match(await page.locator('main').innerText(), /sans valeur contractuelle/);
  await mesurer(page);
  if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/contrat-1.png`, fullPage: true });

  const pdf = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Télécharger le contrat (PDF)' }).click();
  assert.equal((await pdf).suggestedFilename(), 'contrat-sous-traitance.pdf');

  const f = page.locator('#contrat-accepter');
  assert.equal(await f.getByLabel('Votre nom et votre prénom').inputValue(), 'Camille Essai');
  assert.equal(await f.locator('input:checked').count(), 0, 'aucune case pré-cochée');
  assert.equal(await f.getByLabel('Ce qui vous habilite').isVisible(), false);
  await f.getByLabel('Votre qualité').selectOption('adjoint');
  assert.equal(await f.getByLabel('Ce qui vous habilite').isVisible(), true);
  await mesurer(page);

  // Un agent non habilité prépare l’application ; le rappel mène au contrat.
  await page.getByRole('link', { name: 'Continuer sans accepter' }).first().click();
  await page.getByRole('tablist').waitFor();
  if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/contrat-2.png` });
  await page.getByRole('link', { name: 'Lire le contrat' }).first().click();

  await f.getByLabel('Votre qualité').selectOption('maire');
  await f.getByLabel(/J’ai lu le contrat/).check();
  await f.getByLabel(/Je suis habilité/).check();
  await f.getByRole('button', { name: 'Accepter le contrat' }).click();
  await page.getByRole('heading', { name: 'Contrat accepté' }).waitFor();
  assert.match(await page.locator('.contrat-preuve').innerText(), /Camille Essai[\s\S]*Maire[\s\S]*signature-12391@essai\.invalid/);
  await mesurer(page);
  if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/contrat-3.png` });
  await page.getByRole('link', { name: 'Ouvrir la console' }).click();
  await page.getByRole('tablist').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Lire le contrat' }).count(), 0);
  await contexte.close();
});
