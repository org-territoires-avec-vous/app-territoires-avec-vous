// E2E (décision 0086) : « Partager sur Facebook » proposé après la publication
// et sur chaque publication en ligne, lien vers la page publique de l’actualité,
// page lisible (photo, texte) sans violation axe ni CSP.
import { readFileSync } from 'node:fs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { creerStockage } from '../../lib/s3.js';
import { couperReseauExterne } from './reseau.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(1201); const A = uid(1211); const M = uid(1221); const U = uid(1241); const P = uid(1251);
const stockage = creerStockage({ endpoint: 'https://s3.essai.invalid', region: 'fr-par', bucket: 'b', cle: 'k', secret: 's' });

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  for (const t of ['publication', 'media', 'commune_preference', 'domaine']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000121', 'Territoire fictif partage', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99121', 'Facebook A', 'facebook-a', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'facebook-1241@essai.invalid', 'Admin partage') ON CONFLICT (id) DO NOTHING`, [U]);
    await nettoyer(c);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/facebook-a/', $1, $2, 'provisoire')`, [T, A]);
    await c.query(`INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, texte_alt) VALUES ($1, $2, $3, 't/999000121/c/99121/publication/x.webp', 'image/webp', 100, 'Le char fleuri')`, [M, T, A]);
    await c.query(`INSERT INTO publication (id, territoire_id, commune_id, canal, type, titre, corps, statut, publie_le, debut, lieu, photos) VALUES
                     ($1, $2, $3, 'commune', 'evenement', 'Fête du village', 'Venez nombreux.', 'publiee', now() - interval '1 day', now() + interval '3 days', 'Place de l’Église', $4)`, [P, T, A, [M]]);
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, statut) VALUES ($1, $2, 'commune', 'actualite', 'Pas prête', 'X', 'brouillon')`, [T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, stockage, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null, envoyerMail: async () => {},
    authentifier: async () => ({ utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A }),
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

async function axe(page) {
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((x) => `${x.id} : ${x.nodes.map((n) => n.target).join(', ')}`), []);
}

test('console : partage proposé après publication et sur chaque publication en ligne', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/facebook-a/admin#onglet-actualites`);
  const ligne = (titre) => page.locator('#onglet-actualites .lignes > li', { hasText: titre });
  const lien = ligne('Fête du village').getByRole('link', { name: /Partager sur Facebook/ });
  await lien.waitFor();
  const adresse = `${base}/facebook-a/actualite/${P}`;
  assert.equal(new URL(await lien.getAttribute('href')).searchParams.get('u'), adresse);
  assert.equal(await lien.getAttribute('target'), '_blank');
  assert.equal(await ligne('Pas prête').getByRole('link').count(), 0, 'un brouillon ne se partage pas');
  assert.equal(await page.locator('#partager-publication').count(), 0);
  await ligne('Fête du village').getByRole('button', { name: /Copier le lien/ }).click();
  await page.getByText('Lien copié.').waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), adresse);

  await page.getByLabel('Titre', { exact: true }).fill('Marché de Noël');
  await page.getByLabel('Texte', { exact: true }).fill('Samedi sur la place.');
  await page.getByRole('button', { name: 'Publier', exact: true }).click();
  const propose = page.locator('#partager-publication');
  await propose.getByRole('heading', { name: '« Marché de Noël » est en ligne' }).waitFor();
  assert.ok(await propose.getByRole('link').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'visible sans défiler');
  const neuve = new URL(await propose.getByRole('link').getAttribute('href')).searchParams.get('u');
  assert.equal((await page.request.get(neuve)).status(), 200, 'le lien partagé répond');
  await axe(page);
  if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/console.png` });
  await contexte.close();
});

test('page publique de l’actualité', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/facebook-a/actualite/${P}`);
  assert.equal(await page.getByRole('heading', { level: 1 }).innerText().then((t) => t.replace(/^\S+\s+/, '')), 'Fête du village');
  assert.equal(await page.locator('meta[property="og:image"]').getAttribute('content'), 'https://s3.essai.invalid/b/t/999000121/c/99121/publication/x.webp');
  assert.equal(await page.locator('img.actu-photo').getAttribute('alt'), 'Le char fleuri');
  await page.getByText('Place de l’Église').waitFor();
  await axe(page);
  if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/actualite.png` });
  await page.getByRole('link', { name: 'Tout l’agenda' }).click();
  await page.locator('#agenda article', { hasText: 'Fête du village' }).first().waitFor();
  await contexte.close();
});
