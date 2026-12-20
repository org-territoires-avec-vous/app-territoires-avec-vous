// E2E (T24, décision 0056) : depuis l’application de A, le GPS trouve que le
// point est à B ; le signalement part à la mairie de B, la catégorie de même
// libellé est gardée, l’habitant suit la réponse depuis A. Point dans une
// commune pas encore sur la plateforme : position retirée, sa mairie nommée.
// Mobile et bureau ; clavier, axe, texte ≥ 12 px, cibles ≥ 24 px ; réseau
// externe coupé, commune du point par une fausse source côté serveur.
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
const T = uid(5851); const A = uid(5861); const B = uid(5862); const N = uid(5863);
const CAT = { A: uid(5871), B: uid(5872), B2: uid(5873) };
const POINT_B = { latitude: 47.5, longitude: 1.5 };
const POINT_N = { latitude: 47.6, longitude: 1.6 };

let pool; let serveur; let navigateur; let base;
const mails = [];
async function nettoyer(c) {
  await c.query('DELETE FROM signalement WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM signalement_categorie WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM commune_fiche WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000585', 'Val partout', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $4, '99851', 'Bourg A', 'bourg-pa', true, 'active'),
                     ($2, $4, '99852', 'Bourg B', 'bourg-pb', true, 'active'),
                     ($3, $4, '99853', 'Bourg N', 'bourg-pn', true, 'importee')
                   ON CONFLICT (id) DO NOTHING`, [A, B, N, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/bourg-pa/', $1, $2, 'provisoire'), ('localhost', '/bourg-pb/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query('DELETE FROM signalement_categorie WHERE territoire_id = $1', [T]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, destinataires, ordre) VALUES
                     ($1, $4, $5, 'Voirie', '{voirie-a@essai.invalid}', 1),
                     ($2, $4, $6, 'Voirie', '{voirie-b@essai.invalid}', 1),
                     ($3, $4, $6, 'Éclairage', '{eclairage-b@essai.invalid}', 2)`, [CAT.A, CAT.B, CAT.B2, T, A, B]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, telephone) VALUES ($1, $2, '02 11 11 11 11')`, [N, T]);
  });
  pool = creerPool(url);
  const trouverCommune = async (lat, lon) => {
    if (lat === POINT_B.latitude && lon === POINT_B.longitude) return { code_insee: '99852', nom: 'Bourg B' };
    if (lat === POINT_N.latitude && lon === POINT_N.longitude) return { code_insee: '99853', nom: 'Bourg N' };
    throw new Error('panne simulée');
  };
  serveur = construireApp({ sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, pool, trouverCommune,
    envoyerMail: async (m) => { mails.push(m); } }).listen(0);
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
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document.querySelector('#signaler'), { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} ${v.nodes.map((n) => n.target).join()}`), []);
  const m = await page.evaluate(() => ({
    petitTexte: [...document.querySelectorAll('#signaler *')].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
      && parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30)),
    petitesCibles: [...document.querySelectorAll('#signaler button, #signaler select, #signaler textarea, #signaler input[type="text"]')]
      .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.id || e.textContent),
  }));
  assert.deepEqual(m.petitTexte, []);
  assert.deepEqual(m.petitesCibles, []);
}

for (const [largeur, nom] of [[390, 'mobile'], [1280, 'bureau']]) {
  test(`${nom} : le GPS trouve la commune du point, le signalement part à sa mairie, suivi depuis A`, opts, async () => {
    mails.length = 0;
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 }, geolocation: POINT_B, permissions: ['geolocation'] });
    await couperReseauExterne(contexte);
    const page = await contexte.newPage();
    await page.goto(`${base}/bourg-pa/#signaler`);
    const zone = page.locator('#signaler');
    const pour = zone.getByLabel('Signalement pour');
    await pour.waitFor();
    assert.equal(await pour.inputValue(), A);
    await mesurer(page);

    // Au clavier : la catégorie, puis la position.
    await zone.getByRole('group', { name: 'Catégorie' }).getByRole('button', { name: 'Voirie' }).focus();
    await page.keyboard.press('Enter');
    await zone.getByRole('button', { name: 'Utiliser ma position GPS' }).click();
    await zone.getByText('Ce point est à Bourg B : le signalement ira à sa mairie.').waitFor();
    await zone.getByText('La catégorie « Voirie » est gardée.', { exact: false }).waitFor();
    assert.equal(await pour.inputValue(), B);
    // Les catégories sont celles de B ; « Voirie » reste choisie.
    assert.deepEqual(await zone.getByRole('group', { name: 'Catégorie' }).getByRole('button').allInnerTexts(), ['Voirie', 'Éclairage']);
    assert.equal(await zone.getByRole('button', { name: 'Voirie' }).getAttribute('aria-pressed'), 'true');
    await mesurer(page);

    await zone.getByLabel('Description').fill(`Trou devant la salle (${nom})`);
    await zone.getByRole('button', { name: 'Envoyer le signalement' }).click();
    await zone.getByText('La mairie de Bourg B a bien reçu votre signalement.', { exact: false }).waitFor();
    assert.equal(mails.length, 1);
    assert.equal(mails[0].a, 'voirie-b@essai.invalid');
    assert.match(mails[0].texte, /Envoyé depuis l’application de Bourg A/);
    const [s] = await enSuperAdmin(url, (c) => c.query('SELECT commune_id, commune_origine_id FROM signalement WHERE description = $1', [`Trou devant la salle (${nom})`]).then((x) => x.rows));
    assert.deepEqual([s.commune_id, s.commune_origine_id], [B, A]);

    // Le formulaire revient à la commune de l’adresse.
    await zone.getByRole('button', { name: 'Faire un autre signalement' }).click();
    assert.equal(await pour.inputValue(), A);

    await page.reload();
    await zone.getByText('Mes signalements').waitFor();
    assert.match(await zone.innerText(), /Voirie à Bourg B : Reçu/);
    await contexte.close();
  });
}

test('point dans une commune pas encore sur l’application : position retirée, sa mairie nommée', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 }, geolocation: POINT_N, permissions: ['geolocation'] });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/bourg-pa/#signaler`);
  const zone = page.locator('#signaler');
  await zone.getByLabel('Signalement pour').waitFor();
  await zone.getByRole('button', { name: 'Utiliser ma position GPS' }).click();
  await zone.getByText('Ce point est à Bourg N, qui n’est pas encore sur l’application', { exact: false }).waitFor();
  assert.match(await zone.innerText(), /Contactez sa mairie au 02 11 11 11 11\./);
  assert.equal(await zone.getByLabel('Signalement pour').inputValue(), A);
  // La commune non servie n’est pas proposée dans la liste.
  assert.deepEqual(await zone.getByLabel('Signalement pour').locator('option').allInnerTexts(), ['Bourg A (ma commune)', 'Bourg B']);
  await contexte.close();
});

test('panne de la source : position gardée, aucune commune devinée', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 }, geolocation: { latitude: 47.9, longitude: 1.9 }, permissions: ['geolocation'] });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/bourg-pa/#signaler`);
  const zone = page.locator('#signaler');
  await zone.getByLabel('Signalement pour').waitFor();
  await zone.getByRole('button', { name: 'Utiliser ma position GPS' }).click();
  await zone.getByText('La commune de ce point est introuvable pour l’instant', { exact: false }).waitFor();
  assert.equal(await zone.getByLabel('Signalement pour').inputValue(), A);
  await contexte.close();
});
