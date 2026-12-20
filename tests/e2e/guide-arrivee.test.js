// E2E (décision 0035) : guide « Je viens d’emménager » repris de MAT — étapes,
// cases gardées sur le téléphone, progression, coordonnées de la mairie lues dans
// sa fiche (absentes : pas de lien), axe, texte ≥ 12 px, cibles ≥ 24 px.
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
import { sourcesFictives } from '../fixtures/environnement.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(6201); const A = uid(6211); const B = uid(6212);

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000621', 'Territoire fictif guide', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99621', 'Guide A', 'guide-a', true, 'active'), ($2, $3, '99622', 'Guide B', 'guide-b', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/guide-a/', $1, $2, 'provisoire'), ('localhost', '/guide-b/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, telephone, email) VALUES ($1, $2, '01 02 03 04 05', 'mairie@guide-a.invalid')
                   ON CONFLICT (commune_id) DO UPDATE SET telephone = EXCLUDED.telephone, email = EXCLUDED.email`, [A, T]);
  });
  pool = creerPool(url);
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, pool, sourcesEnvironnement: sourcesFictives({}) }).listen(0);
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

async function ouvrir(chemin, contexte) {
  const page = await contexte.newPage();
  await page.goto(base + chemin);
  await page.locator('#bienvenue').waitFor({ state: 'attached' });
  await page.waitForFunction(() => document.querySelector('#guide-compte')?.textContent.includes('démarche'));
  return page;
}

test('la tuile ouvre le guide ; les cases restent cochées ; tout décocher', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 375, height: 900 } });
  await couperReseauExterne(contexte);
  let page = await ouvrir('/guide-a/', contexte);
  await page.getByRole('link', { name: /Je viens d’emménager/ }).click();
  const g = page.locator('#bienvenue');
  await g.waitFor({ state: 'visible' });
  assert.match(await g.innerText(), /Bienvenue à Guide A/);
  assert.equal(await g.getByRole('heading', { level: 3 }).count(), 4, 'quatre étapes');
  const total = await g.getByRole('checkbox').count();
  assert.ok(total >= 15, `${total} démarches`);
  assert.match(await page.locator('#guide-compte').innerText(), new RegExp(`^0 / ${total} `));
  // Coordonnées de la mairie, lues dans la fiche.
  assert.ok(await g.getByRole('link', { name: '01 02 03 04 05' }).first().isVisible());
  assert.ok(await g.getByRole('link', { name: 'mairie@guide-a.invalid' }).isVisible());
  await g.getByRole('checkbox', { name: /Passez vous présenter en mairie/ }).check();
  await g.getByRole('checkbox', { name: /carte grise/ }).check();
  assert.match(await page.locator('#guide-compte').innerText(), new RegExp(`^2 / ${total} démarches faites`));
  // Mesures sur le guide ouvert.
  const m = await page.evaluate(() => ({
    petitTexte: [...document.querySelectorAll('#bienvenue *')].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.slice(0, 30)),
    petitesCibles: [...document.querySelectorAll('#bienvenue a, #bienvenue button, #bienvenue input')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.outerHTML.slice(0, 60)),
  }));
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);
  // Un lien d’étape ouvre l’écran correspondant.
  await g.getByRole('link', { name: /Déchets et déchetteries/ }).first().click();
  await page.locator('#dechets').waitFor({ state: 'visible' });
  // Rechargement : les cases sont retenues.
  await page.close();
  page = await ouvrir('/guide-a/#bienvenue', contexte);
  assert.equal(await page.getByRole('checkbox', { name: /carte grise/ }).isChecked(), true);
  assert.match(await page.locator('#guide-compte').innerText(), /^2 \//);
  await page.getByRole('button', { name: 'Tout décocher' }).click();
  assert.match(await page.locator('#guide-compte').innerText(), /^0 \//);
  assert.equal(await page.getByRole('button', { name: 'Tout décocher' }).isVisible(), false);
  await contexte.close();
});

test('sans fiche, aucune coordonnée inventée', opts, async () => {
  const contexte = await navigateur.newContext();
  await couperReseauExterne(contexte);
  const page = await ouvrir('/guide-b/#bienvenue', contexte);
  const g = page.locator('#bienvenue');
  assert.equal(await g.locator('a[href^="tel:"], a[href^="mailto:"]').count(), 0);
  assert.ok(await g.getByRole('link', { name: /Contacter la mairie/ }).first().isVisible());
  await contexte.close();
});
