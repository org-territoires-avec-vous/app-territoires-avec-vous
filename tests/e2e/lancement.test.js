// E2E : thème bleu par défaut et écran d’ouverture (décision 0079).
// Chromium réel, réseau externe coupé.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { couperReseauExterne } from './reseau.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(9981); const A = uid(9982);

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999009981', 'Territoire lancement', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99903', 'Lancea', 'lancea', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/lancea/', $1, $2, 'provisoire')`, [T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, pool }).listen(0);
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

async function ouvrir(perso, options = {}) {
  const contexte = await navigateur.newContext(options);
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  if (perso) await page.addInitScript((p) => localStorage.setItem('tav_personnalisation', JSON.stringify(p)), perso);
  await page.goto(`${base}/lancea/`);
  return { page, contexte };
}

test('sans choix : thème bleu, jamais écrit dans le téléphone, case « Bleu » cochée, barre du téléphone bleue', opts, async () => {
  const { page, contexte } = await ouvrir();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'bleu');
  assert.equal(await page.evaluate(() => localStorage.getItem('tav_personnalisation')), null, 'le défaut ne s’enregistre pas');
  assert.ok(await page.locator('#personnalisation input[name="theme"][value="bleu"]').isChecked());
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#1f5c99', 'barre du téléphone bleue');
  await page.evaluate(() => document.getElementById('ouvrir-personnalisation')?.click());
  await page.locator('#personnalisation input[name="theme"][value="sombre"]').check({ force: true });
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#121212', 'barre accordée au thème choisi');
  await contexte.close();
});

test('« Couleur de la commune » choisie : conservée au rechargement', opts, async () => {
  const { page, contexte } = await ouvrir({ theme: 'commune' });
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'commune');
  assert.ok(await page.locator('#personnalisation input[name="theme"][value="commune"]').isChecked());
  await contexte.close();
});

test('écran d’ouverture : visible au lancement, ne capte aucun clic, retiré puis absent pendant la visite', opts, async () => {
  const { page, contexte } = await ouvrir();
  const ecran = page.locator('#lancement');
  assert.equal(await ecran.getAttribute('aria-hidden'), 'true');
  assert.equal(await ecran.evaluate((e) => getComputedStyle(e).pointerEvents), 'none');
  assert.match(await page.locator('#lancement img').getAttribute('src'), /\/lancea\/icone\.png$/);
  await ecran.waitFor({ state: 'detached', timeout: 5000 });
  await page.reload();
  assert.equal(await page.locator('#lancement').count(), 0, 'une fois par visite');
  await contexte.close();
});

test('écran d’ouverture immobile sous « Réduire les animations »', opts, async () => {
  const { page, contexte } = await ouvrir(null, { reducedMotion: 'reduce' });
  const nom = await page.locator('#lancement .lancement-icone').evaluate((e) => getComputedStyle(e).animationName).catch(() => 'retiré');
  assert.ok(nom === 'none' || nom === 'retiré', `animation : ${nom}`);
  await contexte.close();
});

test('ouverture instantanée : l’accueil est gardé sur le téléphone et s’ouvre sans réseau', opts, async () => {
  const { page, contexte } = await ouvrir();
  // Le service worker prend la main, puis une ouverture « réseau d’abord » remplit la copie.
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
  await page.reload();
  const gardee = await page.evaluate(async () => !!(await caches.match(new URL('./', location.href).href, { cacheName: 'tav-accueil-v1' })));
  assert.ok(gardee, 'copie de l’accueil gardée');
  await contexte.setOffline(true);
  await page.reload();
  assert.match(await page.title(), /Lancea/, 'accueil affiché hors connexion');
  assert.ok(await page.locator('#personnalisation').count(), 'page complète, pas une page d’erreur');
  await contexte.close();
});

test('manifeste : écran de lancement du téléphone sur le bleu du thème par défaut', opts, async () => {
  const r = await fetch(`${base}/lancea/manifest.webmanifest`);
  const m = await r.json();
  assert.equal(m.background_color, '#1f5c99');
});
