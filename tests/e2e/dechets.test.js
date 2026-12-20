// E2E (décision 0055) : l’écran Déchets comme MAT. La carte « Ma déchetterie »
// donne l’état et les horaires été / hiver (jours regroupés, jours fermés
// nommés, saison en cours d’abord) ; les autres sites se déplient au clic et
// peuvent devenir « ma déchetterie ». Aucun horaire inventé ; pas de liste des
// déchets acceptés. axe sans violation, texte ≥ 12 px, cibles ≥ 24 px.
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
const T = uid(7031); const A = uid(7032);

// Été : lundi et mercredi à samedi 9 h–12 h et 14 h–18 h (plages dans le désordre) ; hiver : 10 h–12 h, 14 h–17 h.
const jours = [1, 3, 4, 5, 6];
const plages = (matin, soir) => JSON.stringify(jours.flatMap((jour) => [
  { jour, ouverture: soir[0], fermeture: soir[1] }, { jour, ouverture: matin[0], fermeture: matin[1] }]));
const ETE = plages(['09:00', '12:00'], ['14:00', '18:00']);
const HIVER = plages(['10:00', '12:00'], ['14:00', '17:00']);
// Constant : 8 h 30 – 12 h, 13 h 45 – 17 h, toute l’année.
const CONSTANT = plages(['08:30', '12:00'], ['13:45', '17:00']);

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM dechetterie WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000703', 'Val déchets', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude)
                   VALUES ($1, $2, '99703', 'Bourg déchets', 'bourg-dechets', true, 'active', 47.8, 1.8) ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/bourg-dechets/', $1, $2, 'provisoire')`, [T, A]);
    await c.query(`INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver, dechets_acceptes) VALUES
                     ($1, 'Site saisonnier', '1 route du Val', 47.81, 1.8, $2, $3, '04-01', '10-01', '{Végétaux,Gravats}'),
                     ($1, 'Site constant', '2 rue Haute', 47.9, 1.9, $4, $4, '04-15', '10-15', '{}'),
                     ($1, 'Site muet', '3 chemin Bas', 48.2, 2.2, '[]', '[]', '04-01', '10-01', '{}')`, [T, ETE, HIVER, CONSTANT]);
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

async function mesurer(page) {
  const m = await page.evaluate(() => ({
    petitTexte: [...document.querySelectorAll('#dechets *')].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30)),
    petitesCibles: [...document.querySelectorAll('#dechets button, #dechets summary')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.outerHTML.slice(0, 80)),
  }));
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
}

test('Ma déchetterie : horaires été / hiver regroupés ; les autres se déplient', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/bourg-dechets/#dechets`);
  const ma = page.locator('#dechets .ma-dechetterie');
  await ma.getByRole('heading', { name: 'Site saisonnier' }).waitFor();
  const texte = (await ma.innerText()).replace(/[\u00a0\u2060]+/g, (x) => (x.includes('\u00a0') ? ' ' : ''));
  for (const attendu of [
    'Été (avril → septembre)', 'Hiver (octobre → mars)',
    'Lundi, mercredi, jeudi, vendredi, samedi : 9 h – 12 h, 14 h – 18 h',
    'Lundi, mercredi, jeudi, vendredi, samedi : 10 h – 12 h, 14 h – 17 h',
    'Fermée : mardi, dimanche', '1 route du Val · à',
  ]) assert.ok(texte.includes(attendu), `attendu : ${attendu}\n${texte}`);
  assert.match(texte, /· en cours/);
  assert.doesNotMatch(texte, /Végétaux|Gravats/, 'pas de liste des déchets acceptés');
  assert.match(await ma.innerText(), /9\u00a0h\u00a0–\u2060\u00a012\u00a0h/, 'une plage ne se coupe pas');

  // Les autres : repliés, leur nom et leur état seulement.
  const autres = page.locator('#dechets details.site-replie');
  assert.equal(await autres.count(), 2);
  for (const d of await autres.all()) assert.equal(await d.getAttribute('open'), null);
  await mesurer(page);
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run('#dechets', { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);

  // Même horaires toute l’année : un seul bloc ; aucune plage : rien d’inventé.
  const constant = autres.filter({ hasText: 'Site constant' });
  await constant.locator('summary').click();
  const tc = (await constant.innerText()).replace(/[\u00a0\u2060]+/g, (x) => (x.includes('\u00a0') ? ' ' : ''));
  assert.match(tc, /Toute l’année/);
  assert.doesNotMatch(tc, /Été|Hiver/);
  assert.match(tc, /8 h 30 – 12 h, 13 h 45 – 17 h/);
  const muet = autres.filter({ hasText: 'Site muet' });
  await muet.locator('summary').click();
  assert.match(await muet.innerText(), /Horaires non renseignés\./);
  await mesurer(page);

  // Changer de déchetterie : le choix reste sur le téléphone.
  await constant.getByRole('button', { name: 'En faire ma déchetterie' }).click();
  await ma.getByRole('heading', { name: 'Site constant' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('tav_dechetterie')) !== null, true);
  assert.ok((await page.locator('#dechets details.site-replie').allInnerTexts()).some((t) => t.includes('Site saisonnier')));
  await contexte.close();
});
