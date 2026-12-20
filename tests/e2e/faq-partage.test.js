// E2E (T28, décision 0057) : la mairie de A propose une entrée de sa FAQ au
// territoire ; l’intercommunalité la relit (texte modifié, {commune}) et la
// valide ; la mairie voit « validée » et peut retirer sa copie locale (jamais
// d’office). Clavier, axe, texte ≥ 12 px, cibles ≥ 24 px ; réseau externe coupé.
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
const T = uid(4901); const A = uid(4911); const B = uid(4912); const U = uid(4991); const F = uid(4921);
const MAIRIE_A = { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A };
const TERRITOIRE = { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null };

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM mel_question WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM faq_proposition WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM faq_entree WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000491', 'CC du Partage', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99491', 'Partageuse A', 'partageuse-a', true, 'active'), ($2, $3, '99492', 'Partageuse B', 'partageuse-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'partage-4991@essai.invalid', 'Admin partage') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/partageuse-a/', $1, $2, 'provisoire'), ('localhost', '/partageuse-b/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query(`INSERT INTO faq_entree (id, territoire_id, commune_id, question, reponse, priorite, source) VALUES
                     ($1, $2, $3, 'Où déposer les encombrants ?', 'À la déchetterie, rue du Stade à Partageuse A.', 50, 'saisie')`, [F, T, A]);
  });
  pool = creerPool(url);
  // /partageuse-a/admin = console de la mairie de A ; /partageuse-b/admin = console de l’intercommunalité.
  serveur = construireApp({ pool, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null,
    authentifier: async (req) => {
      if (req.originalUrl.startsWith('/partageuse-a/')) return MAIRIE_A;
      if (req.originalUrl.startsWith('/partageuse-b/')) return TERRITOIRE;
      return null;
    } }).listen(0);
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

async function mesurer(page, ou = 'body') {
  const m = await page.evaluate((sel) => ({
    petitTexte: [...document.querySelectorAll(`${sel} *`)].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30)),
    petitesCibles: [...document.querySelectorAll(`${sel} a, ${sel} button, ${sel} select, ${sel} textarea, ${sel} input:not([type=checkbox]):not([type=radio]), ${sel} summary`)]
      .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.outerHTML.slice(0, 80)),
  }), ou);
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);
}

async function ouvrir(chemin) {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}${chemin}`);
  return { contexte, page };
}

test('proposer, relire et valider, puis retirer la copie locale', opts, async () => {
  // 1. La mairie de A propose son entrée.
  let { contexte, page } = await ouvrir('/partageuse-a/admin#onglet-mel');
  let p = page.locator('#onglet-mel');
  const ligne = p.locator('li', { hasText: 'Où déposer les encombrants ?' });
  await ligne.waitFor();
  await ligne.getByText('Proposer au territoire', { exact: true }).first().click();
  await ligne.getByLabel('Commentaire pour l’intercommunalité (facultatif)').fill('Valable dans tout le territoire.');
  await mesurer(page, 'main');
  await ligne.getByRole('button', { name: 'Proposer au territoire' }).click();
  await page.getByText('Proposée au territoire : l’intercommunalité va la relire.').waitFor();
  await p.locator('li', { hasText: 'Où déposer les encombrants ?' }).getByText(/Partage : proposée au territoire, en attente/).waitFor();
  await contexte.close();

  // 2. L’intercommunalité relit, retire l’adresse propre à A, valide.
  ({ contexte, page } = await ouvrir('/partageuse-b/admin#onglet-territoire-mel'));
  p = page.locator('#onglet-territoire-mel');
  await p.getByRole('heading', { name: 'Propositions des mairies à traiter (1)' }).waitFor();
  const prop = p.locator('li', { hasText: 'Proposée par Partageuse A' });
  assert.match(await prop.innerText(), /Commentaire de la mairie : Valable dans tout le territoire\./);
  assert.match(await prop.innerText(), /Aucune autre commune n’a sa propre réponse à cette question\./);
  await prop.getByText('Relire et valider').click();
  await prop.getByLabel('Réponse de MEL').fill('Les encombrants de {commune} vont à la déchetterie intercommunale.');
  await mesurer(page, 'main');
  await prop.getByRole('button', { name: 'Valider pour le territoire' }).click();
  await page.getByText('Validée : la réponse sert dans toutes les communes sans réponse propre.').waitFor();
  await p.getByRole('heading', { name: 'FAQ du territoire (1)' }).waitFor();
  assert.match(await p.innerText(), /partagée par une mairie/);
  await mesurer(page, 'main');
  await contexte.close();

  // 3. La mairie de A voit « validée » ; sa copie reste active jusqu’à ce qu’elle la retire.
  ({ contexte, page } = await ouvrir('/partageuse-a/admin#onglet-mel'));
  p = page.locator('#onglet-mel');
  await p.getByText(/Partage : validée par l’intercommunalité/).waitFor();
  await p.getByRole('button', { name: 'Retirer ma réponse locale à « Où déposer les encombrants ? »' }).click();
  await page.getByText('Réponse locale retirée : celle du territoire répond désormais.').waitFor();
  await p.locator('li', { hasText: 'Où déposer les encombrants ?' }).getByText('retirée', { exact: true }).waitFor();
  await mesurer(page, 'main');
  await contexte.close();
});
