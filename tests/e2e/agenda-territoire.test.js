// E2E (décision 0054) : l’agenda du territoire. Onglet au nom du territoire,
// chaque manifestation dit sa commune et sa distance ; « Autour de nous »
// filtre au rayon de la mairie et NOMME celles dont la distance est inconnue.
// Rien d’un autre territoire ; axe sans violation, texte ≥ 12 px, cibles ≥ 24 px.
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
const T = uid(6921); const T2 = uid(6922);
const A = uid(6931); const B = uid(6932); const L = uid(6933); const E = uid(6934); const C = uid(6935);

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM publication WHERE territoire_id = ANY($1)', [[T, T2]]);
  await c.query('DELETE FROM commune_preference WHERE territoire_id = ANY($1)', [[T, T2]]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = ANY($1)`, [[T, T2]]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000693', 'Val agenda', true), ($2, '999000694', 'Autre val agenda', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    // B ≈ 7,5 km de A ; L ≈ 37 km (hors rayon de 15 km) ; E sans coordonnées.
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
                     ($1, $6, '99696', 'Bourg A', 'bourg-a', true, 'active', 47.8, 1.8),
                     ($2, $6, '99697', 'Bourg B', 'bourg-b', true, 'active', 47.8, 1.9),
                     ($3, $6, '99698', 'Bourg L', 'bourg-l', true, 'active', 47.8, 2.3),
                     ($4, $6, '99689', 'Bourg E', 'bourg-e', true, 'active', NULL, NULL),
                     ($5, $7, '99688', 'Bourg C', 'bourg-c', true, 'active', 47.8, 1.85)
                   ON CONFLICT (id) DO NOTHING`, [A, B, L, E, C, T, T2]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/bourg-a/', $1, $2, 'provisoire')`, [T, A]);
    const ev = (t, commune, titre, jours) => c.query(
      `INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, debut, statut, publie_le)
       VALUES ($1, $2, $3, 'evenement', $4, '', now() + make_interval(days => $5), 'publiee', now())`,
      [t, commune, commune ? 'commune' : 'territoire', titre, jours],
    );
    await ev(T, A, 'Loto de A', 2);
    await ev(T, B, 'Brocante de B', 3);
    await ev(T, L, 'Fête de L', 4);
    await ev(T, E, 'Concert de E', 5);
    await ev(T, null, 'Forum du territoire', 6);
    await ev(T2, C, 'Bal de C', 3);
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

async function mesurer(page, zone) {
  const m = await page.evaluate((z) => ({
    petitTexte: [...document.querySelectorAll(`${z} *`)].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30)),
    petitesCibles: [...document.querySelectorAll(`${z} a, ${z} button, ${z} label`)].filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.outerHTML.slice(0, 80)),
  }), zone);
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
}

test('agenda : « Ma commune » puis tout le territoire, et « Autour de nous »', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/bourg-a/#agenda`);
  const zone = page.locator('#agenda');

  // Premier onglet : la commune seule (comportement inchangé).
  const commune = zone.locator('#agenda-panneau-commune');
  await commune.getByRole('heading', { name: 'Loto de A' }).waitFor();
  assert.doesNotMatch(await commune.innerText(), /Brocante de B/);

  // Onglet du territoire, à son nom (lu dans l’API).
  await zone.getByRole('tab', { name: 'Val agenda' }).click();
  const t = zone.locator('#agenda-panneau-territoire');
  await t.getByRole('heading', { name: 'Forum du territoire' }).waitFor();
  const texte = await t.innerText();
  for (const attendu of ['Bourg A (ma commune)', 'Bourg B, à 7,5 km', 'Fête de L', 'Concert de E', '5 manifestations à venir.']) {
    assert.ok(texte.includes(attendu), `attendu : ${attendu}\n${texte}`);
  }
  assert.doesNotMatch(texte, /Bal de C/, 'autre territoire');
  assert.equal(await t.getByRole('button', { name: 'Tout le territoire' }).getAttribute('aria-pressed'), 'true');
  await mesurer(page, '#agenda');
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run('#agenda', { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);

  // Autour de nous (15 km, rayon par défaut) : L sort (trop loin), E sort ET est nommée (distance inconnue).
  await t.getByRole('button', { name: 'Autour de nous (15 km)' }).click();
  await t.getByText('3 manifestations à venir.', { exact: false }).waitFor();
  const autour = await t.innerText();
  assert.doesNotMatch(autour, /Fête de L/);
  assert.doesNotMatch(autour, /Concert de E/);
  assert.match(autour, /Forum du territoire/);
  assert.match(autour, /1 dont la distance est inconnue : voir « Tout le territoire »\./);

  // Clavier : flèche gauche revient à « Ma commune ».
  await zone.getByRole('tab', { name: 'Val agenda' }).press('ArrowLeft');
  assert.equal(await zone.getByRole('tab', { name: 'Ma commune' }).getAttribute('aria-selected'), 'true');
  assert.ok(await commune.isVisible());
  await contexte.close();
});
