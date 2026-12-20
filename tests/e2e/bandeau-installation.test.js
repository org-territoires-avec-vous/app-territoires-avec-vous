// E2E : bandeau d’installation de MAT (décision 0048) — visible tant que
// l’application n’est ni installée ni écartée, étapes selon le téléphone.
// Chromium réel, réseau externe coupé.
import { readFileSync } from 'node:fs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { couperReseauExterne } from './reseau.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(5701); const A = uid(5711);
const AXE = new URL('../../node_modules/axe-core/axe.min.js', import.meta.url).pathname;

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000571', 'Territoire installation', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99571', 'Installa', 'installa', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/installa/', $1, $2, 'provisoire')`, [T, A]);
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

async function ouvrir(options = {}) {
  const contexte = await navigateur.newContext(options);
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/installa/`);
  return { page, contexte };
}

test('ordinateur : bandeau, étapes PC sans invite du navigateur, ✕ retenu sur l’appareil', opts, async () => {
  const { page, contexte } = await ouvrir();
  const bandeau = page.locator('#bandeau-installation');
  await bandeau.waitFor();
  assert.equal(await page.locator('#ib-titre').innerText(), 'Installez Installa sur votre ordinateur');
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document.querySelector('#bandeau-installation'), { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => v.id), []);
  const croix = await page.locator('#ib-fermer').boundingBox();
  assert.ok(croix.width >= 24 && croix.height >= 24, `croix ${croix.width}×${croix.height}`);

  await page.getByRole('button', { name: 'Installer', exact: true }).click();
  const aide = page.getByRole('dialog', { name: 'Installer Installa' });
  await aide.waitFor();
  assert.ok(await aide.getByRole('heading', { name: 'Ordinateur' }).isVisible());
  assert.ok(await aide.getByRole('heading', { name: 'iPhone, iPad' }).isHidden());
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Fermer le bandeau d’installation' }).click();
  assert.ok(await bandeau.isHidden());
  await page.reload();
  await page.locator('#ib-titre').waitFor({ state: 'attached' });
  assert.ok(await bandeau.isHidden(), 'écarté : ne revient pas');
  await contexte.close();
});

test('iPhone : texte et étapes de Safari ; application installée : pas de bandeau', opts, async () => {
  const { page, contexte } = await ouvrir({ ...devices['iPhone 13'] });
  await page.locator('#bandeau-installation').waitFor();
  assert.equal(await page.locator('#ib-titre').innerText(), 'Installez Installa sur votre iPhone / iPad');
  await page.locator('#bandeau-installation').click();
  assert.ok(await page.getByRole('heading', { name: 'iPhone, iPad' }).isVisible());
  await contexte.close();

  const installee = await navigateur.newContext();
  await couperReseauExterne(installee);
  const p = await installee.newPage();
  await p.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { value: true }); });
  await p.goto(`${base}/installa/`);
  await p.locator('#ib-titre').waitFor({ state: 'attached' });
  assert.ok(await p.locator('#bandeau-installation').isHidden());
  await installee.close();
});
