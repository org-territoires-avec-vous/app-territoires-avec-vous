// E2E (décision 0091) : la mairie ajoute un objet, l’habitant le voit depuis la
// tuile, à côté de « Documents officiels » ; marqué « rendu », il disparaît.
// Une panne ne se lit pas « aucun objet ». Axe, texte ≥ 12 px, cibles ≥ 24 px.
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

const PHOTO = readFileSync(new URL('../../data/demo/objet-A-0.jpg', import.meta.url));
const cles = new Map();
const effaces = [];
// Stockage de l’essai : l’envoi du navigateur est intercepté (« s3.essai.invalid »).
const stockage = {
  urlEnvoi: (cle, { type }) => { cles.set(cle, type); return { url: `https://s3.essai.invalid/${cle}`, en_tetes: { 'content-type': type } }; },
  urlPublique: (cle) => `https://s3.essai.invalid/${cle}`,
  decrire: async (cle) => (cles.has(cle) ? { taille: 1000, type: cles.get(cle) } : null),
  debut: async (cle) => (cles.get(cle) === 'image/webp' ? Buffer.from('RIFF0000WEBP') : Buffer.from([0xff, 0xd8, 0xff])),
  supprimer: async (cle) => { effaces.push(cle); },
};
const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(3801); const A = uid(3811); const U = uid(3891);
let pool; let serveur; let navigateur; let base;
const nettoyer = async (c) => {
  await c.query('DELETE FROM objet_trouve WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM media WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
};
before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999003801', 'CC Trouvailles', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99381', 'Trouvailles', 'trouvailles', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'objets-3891@essai.invalid', 'Admin objets') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/trouvailles/', $1, $2, 'provisoire')`, [T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, stockage, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null,
    authentifier: async (req) => (/^\/trouvailles\/(api\/)?admin/.test(req.originalUrl) ? { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A } : null) }).listen(0);
  base = `http://localhost:${serveur.address().port}/trouvailles/`;
  navigateur = await chromium.launch();
});
after(async () => {
  if (!url) return;
  await navigateur?.close();
  serveur?.closeAllConnections(); serveur?.close();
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

test('ajouté par la mairie, vu par l’habitant, retiré une fois rendu', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 844 } });
  await couperReseauExterne(contexte);
  await contexte.route('https://s3.essai.invalid/**', (r) => r.fulfill(r.request().method() === 'GET'
    ? { contentType: 'image/jpeg', body: PHOTO } : { status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'PUT' } }));
  const console_ = await contexte.newPage();
  await console_.goto(`${base}admin#onglet-objets-trouves`);
  const p = console_.locator('#onglet-objets-trouves');
  await p.getByText('Aucun objet affiché.').waitFor();
  await p.getByText('Ajouter un objet').click();
  await p.getByLabel('Objet', { exact: true }).fill('Trousseau de clés');
  await p.getByLabel('Lieu où il a été trouvé (facultatif)').fill('Place de l’église');
  await p.getByLabel('Trouvé le').fill('2026-01-05');
  await p.getByLabel('Photo (facultative)').setInputFiles({ name: 'cles.jpg', mimeType: 'image/jpeg', buffer: PHOTO });
  await mesurer(console_, 'main');
  await p.getByRole('button', { name: 'Enregistrer l’objet' }).click();
  await p.getByText('Objet enregistré.').waitFor();

  const page = await contexte.newPage();
  await page.goto(base);
  const tuile = page.locator('a.tuile[href$="#objets-trouves"]');
  const y = async (l) => Math.round((await l.boundingBox()).y);
  assert.equal(await y(tuile), await y(page.locator('a.tuile[href$="#documents"]')), 'même rangée que « Documents officiels »');
  await tuile.click();
  await page.locator('#objets-trouves').getByRole('heading', { name: 'Trousseau de clés' }).waitFor();
  await page.getByText('Trouvé le 5 janvier 2026').waitFor();
  const image = page.locator('#objets-trouves img[alt="Photo : Trousseau de clés"]');
  await image.waitFor();
  await page.waitForFunction(() => document.querySelector('#objets-trouves .objet-trouve img').naturalWidth > 0);
  assert.equal(await image.evaluate((e) => getComputedStyle(e).objectFit), 'contain', 'photo entière');
  await mesurer(page, '#objets-trouves');

  await console_.locator('#onglet-objets-trouves li').getByText('Modifier').click();
  await p.getByRole('img', { name: 'Photo actuelle : Trousseau de clés' }).waitFor();
  await mesurer(console_, 'main');

  await p.getByRole('button', { name: 'Marquer comme rendu : Trousseau de clés' }).click();
  await p.getByText('Objets rendus (1)').waitFor();
  assert.equal(effaces.length, 1, 'photo effacée du stockage');
  await page.reload();
  await page.getByText('Aucun objet trouvé n’est signalé par la mairie en ce moment.').waitFor();

  await page.route('**/api/objets-trouves', (r) => r.abort());
  await page.reload();
  await page.getByText('Objets trouvés indisponibles pour l’instant.').waitFor();
  assert.equal(await page.getByText('Aucun objet trouvé').count(), 0, 'une panne n’est pas une liste vide');
  await page.goto(base);
  await contexte.close();
});
