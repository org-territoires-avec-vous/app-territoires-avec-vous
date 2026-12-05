// E2E (T05) : deux communes sur la même adresse partagée s’installent comme deux
// applications distinctes. Navigateur Chromium réel, réseau externe coupé.
//
// Vérifié : deux manifests sans erreur d’installabilité (Chrome), aux id et
// portées distincts ; deux service workers, un par portée. Chaque
// enregistrement de service worker porte son propre PushManager, donc ses
// propres abonnements : l’abonnement réel exige le service push du navigateur
// (réseau), il est vérifié en recette (T21).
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
const T = uid(5001); const A = uid(5011); const B = uid(5012);

let pool; let serveur; let navigateur; let base;

const nettoyer = (c) => c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000501', 'E2E', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99501', 'Rozières E2E', 'rozieres-e2e', true, 'active'),
                     ($2, $3, '99502', 'Meung E2E', 'meung-e2e', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/rozieres-e2e/', $1, $2, 'provisoire'),
                     ('localhost', '/meung-e2e/', $1, $3, 'provisoire')`, [T, A, B]);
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

async function ouvrir(contexte, chemin) {
  const page = await contexte.newPage();
  await page.goto(base + chemin);
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  const cdp = await contexte.newCDPSession(page);
  const { errors: erreursManifest } = await cdp.send('Page.getAppManifest');
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
  const manifest = await page.evaluate(async () => (await fetch(document.querySelector('link[rel=manifest]').href)).json());
  return { page, scope, erreursManifest, installabilityErrors, manifest };
}

test('deux communes sur la même adresse : deux applications installables distinctes', opts, async () => {
  const contexte = await navigateur.newContext();
  await couperReseauExterne(contexte);
  try {
    const a = await ouvrir(contexte, '/rozieres-e2e/');
    const b = await ouvrir(contexte, '/meung-e2e/');

    for (const x of [a, b]) {
      assert.deepEqual(x.erreursManifest, [], 'manifest sans erreur');
      assert.deepEqual(x.installabilityErrors.map((e) => e.errorId), [], 'installable');
    }
    assert.equal(a.scope, `${base}/rozieres-e2e/`);
    assert.equal(b.scope, `${base}/meung-e2e/`);
    assert.equal(a.manifest.name, 'Rozières E2E Avec Toi');
    assert.equal(b.manifest.name, 'Meung E2E Avec Toi');
    assert.notEqual(a.manifest.id, b.manifest.id);

    // Deux enregistrements, donc deux PushManager et deux jeux d’abonnements.
    const portees = await a.page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope).sort());
    assert.deepEqual(portees, [`${base}/meung-e2e/`, `${base}/rozieres-e2e/`]);
    const distincts = await a.page.evaluate(async () => {
      const [r1, r2] = await navigator.serviceWorker.getRegistrations();
      return r1.pushManager !== r2.pushManager;
    });
    assert.ok(distincts);
  } finally {
    await contexte.close();
  }
});
