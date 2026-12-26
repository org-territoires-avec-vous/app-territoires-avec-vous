// E2E : un écran se charge à son ouverture, pas au démarrage (décision 0083).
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
const T = uid(9983); const A = uid(9984);

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999009983', 'Territoire démarrage', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99904', 'Demarra', 'demarra', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/demarra/', $1, $2, 'provisoire')`, [T, A]);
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

async function ouvrir(chemin, viewport) {
  const contexte = await navigateur.newContext({ viewport });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  const lus = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/demarra/')) lus.push(u.pathname.slice('/demarra/'.length)); });
  await page.goto(`${base}/demarra/${chemin}`);
  await page.waitForLoadState('networkidle');
  return { page, contexte, lus };
}

// Lectures propres à un écran fermé : aucune ne part au démarrage.
const ECRAN_SEUL = ['api/territoire/communes', 'api/annuaire/associations', 'api/annuaire/entreprises', 'api/conseil',
  'api/marches', 'api/objets-trouves', 'api/sorties', 'api/agenda/territoire', 'api/mel/categories', 'api/mel/arbre', 'api/urbanisme',
  'api/idees', 'api/signalements/carte', 'vendor/leaflet/leaflet.js', 'meteo-mat.js', 'carte-signalements.js'];

test('téléphone : l’accueil seul au démarrage ; un écran se remplit à son ouverture, nommé par son titre', opts, async () => {
  const { page, contexte, lus } = await ouvrir('', { width: 375, height: 800 });
  assert.deepEqual(lus.filter((l) => ECRAN_SEUL.includes(l)), [], 'aucune lecture d’écran fermé');
  assert.ok(lus.includes('api/publications'), 'les actualités restent au démarrage (pastille de la tuile)');
  assert.equal(await page.locator('#idees h2').count(), 0, 'écran fermé : pas encore rempli');
  await page.evaluate(() => { location.hash = 'idees'; });
  const titre = page.locator('#idees h2').first();
  await titre.waitFor();
  assert.ok(lus.includes('api/idees'), 'lu à l’ouverture');
  await page.waitForFunction(() => document.getElementById('idees').getAttribute('aria-label') !== 'idees');
  assert.equal(await page.locator('#idees').getAttribute('aria-label'), (await titre.textContent()).trim());
  assert.ok(await titre.evaluate((t) => document.activeElement === t), 'focus sur le titre une fois rempli');
  // Refermé puis rouvert : pas de seconde lecture.
  const avant = lus.filter((l) => l === 'api/idees').length;
  await page.evaluate(() => { location.hash = ''; });
  await page.evaluate(() => { location.hash = 'idees'; });
  await page.waitForLoadState('networkidle');
  assert.equal(lus.filter((l) => l === 'api/idees').length, avant, 'une seule lecture');
  await contexte.close();
});

test('arrivée sur une adresse d’écran (#agenda) : l’écran se remplit', opts, async () => {
  const { page, contexte } = await ouvrir('#agenda', { width: 375, height: 800 });
  await page.getByRole('heading', { name: 'Agenda', exact: true, level: 2 }).waitFor();
  await contexte.close();
});

test('bureau : cartes lues au-delà de 1024 px seulement, et quand la fenêtre s’élargit', opts, async () => {
  const { page, contexte, lus } = await ouvrir('', { width: 375, height: 800 });
  assert.ok(!lus.includes('api/sorties'), 'téléphone : cartes du bureau non lues');
  const lue = page.waitForRequest((r) => r.url().endsWith('/demarra/api/sorties'), { timeout: 5000 });
  await page.setViewportSize({ width: 1280, height: 900 });
  await lue;
  await contexte.close();
});

// Décision 0084 : fichiers versionnés par leur contenu, gardés dans le téléphone.
test('fichiers versionnés par leur contenu : gardés un an, sauf sans la bonne empreinte et sw.js', opts, async () => {
  // ⚠️ Playwright désactive le cache HTTP dès qu’une route est interceptée (couperReseauExterne,
  // obligatoire) : on vérifie donc ce qui le garantit — chaque fichier demandé porte son
  // empreinte, et cette adresse est servie « immutable ».
  const contexte = await navigateur.newContext({ viewport: { width: 375, height: 800 } });
  await couperReseauExterne(contexte);
  const recus = [];
  const noter = (req) => { if (/\.(js|css|woff2)(\?|$)/.test(req.url)) recus.push(req.url); };
  serveur.on('request', noter);
  const page = await contexte.newPage();
  await page.goto(`${base}/demarra/`);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => { location.hash = 'meteo'; });
  await page.locator('#meteo h2').first().waitFor();
  await page.waitForLoadState('networkidle');
  serveur.off('request', noter);
  for (const f of ['coquille.js', 'essentiel.js', 'carburants.js', 'polices/nunito-latin.woff2', 'meteo-mat.js', 'meteo-mat.css']) {
    assert.ok(recus.some((u) => u.startsWith(`/demarra/${f}?v=`) && /\?v=[0-9a-f]{12}$/.test(u)), `${f} versionné`);
  }
  assert.deepEqual(recus.filter((u) => !u.includes('?v=') && !u.endsWith('/sw.js')), [], 'aucun fichier sans empreinte');
  const v = recus.find((u) => u.includes('coquille.js?v=')).split('?v=')[1];
  const entete = async (chemin) => (await fetch(`${base}/demarra/${chemin}`)).headers.get('cache-control');
  assert.equal(await entete(`coquille.js?v=${v}`), 'public, max-age=31536000, immutable');
  assert.equal(await entete('coquille.js?v=000000000000'), 'no-cache', 'empreinte périmée : revalidé');
  assert.equal(await entete('coquille.js'), 'no-cache');
  assert.equal(await entete(`sw.js?v=${v}`), 'no-cache', 'service worker jamais figé');
  await contexte.close();
});
