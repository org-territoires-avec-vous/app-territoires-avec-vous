// E2E (T26, décision 0057) : l’intercommunalité saisit une fiche dans sa
// console (deux lieux, horaires laissés vides, une commune ciblée) ; l’habitant
// de la commune ciblée la voit dans « Services du territoire » (plan du site),
// avec la distance du lieu et le renvoi au contact, mobile et bureau ; une
// commune non ciblée ne la voit pas. Clavier, axe, texte ≥ 12 px, cibles ≥ 24 px ;
// réseau externe coupé.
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
const T = uid(6451); const A = uid(6461); const B = uid(6462); const U = uid(6491);
const TERRITOIRE = { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null };

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM mel_question WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM faq_entree WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM service_territoire WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000645', 'CC des Services', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
                     ($1, $3, '99645', 'Servie A', 'servie-a', true, 'active', 47.8, 1.7), ($2, $3, '99646', 'Servie B', 'servie-b', true, 'active', 47.9, 1.8)
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'services-6491@essai.invalid', 'Admin services') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/servie-a/', $1, $2, 'provisoire'), ('localhost', '/servie-b/', $1, $3, 'provisoire')`, [T, A, B]);
  });
  pool = creerPool(url);
  // /servie-b/admin = console de l’intercommunalité.
  serveur = construireApp({ pool, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null,
    authentifier: async (req) => (req.originalUrl.startsWith('/servie-b/') ? TERRITOIRE : null) }).listen(0);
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

test('console de l’intercommunalité : une fiche saisie, ciblée sur A, publiée', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/servie-b/admin#onglet-services`);
  const p = page.locator('#onglet-services');
  await p.getByRole('heading', { name: 'Services intercommunaux' }).waitFor();
  await p.getByText('Aucun service.').waitFor();
  await p.getByText('Ajouter un service').click();
  const f = p.locator('form').first();
  await f.getByLabel('Nom du service').fill('Relais petite enfance');
  await f.getByLabel('Description').fill('Informations sur les modes de garde.');
  await f.getByLabel('Téléphone').fill('02 38 00 00 00');
  await f.getByLabel('Lieu (adresse ou nom)').fill('Maison de l’enfance, Servie B');
  await f.getByLabel('Latitude (facultative)').fill('47,9');
  await f.getByLabel('Longitude (facultative)').fill('1,8');
  await f.getByRole('button', { name: 'Ajouter un lieu' }).click();
  await f.getByLabel('Itinérant (pas d’adresse fixe)').nth(1).check();
  await f.getByLabel('Servie A').check();
  await f.getByLabel('État').selectOption('publiee');
  await mesurer(page, 'main');
  await f.getByRole('button', { name: 'Enregistrer le service' }).click();
  await page.getByText('Service enregistré.').waitFor();
  await p.getByText('Petite enfance · publiée · 1 commune(s) ciblée(s) · sans horaires').waitFor();
  await mesurer(page, 'main');
  await contexte.close();
});

for (const [largeur, nom] of [[390, 'mobile'], [1280, 'bureau']]) {
  test(`${nom} : l’habitant de A voit la fiche (plan du site, distance, contact) ; B ne la voit pas`, opts, async () => {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 } });
    await couperReseauExterne(contexte);
    const page = await contexte.newPage();
    await page.goto(`${base}/servie-a/plan-du-site`);
    await page.getByRole('link', { name: 'Services du territoire' }).click();
    const zone = page.locator('#services');
    await zone.getByRole('heading', { name: 'Services du territoire', level: 2 }).waitFor();
    await zone.getByRole('heading', { name: 'Relais petite enfance', level: 4 }).waitFor();
    const texte = await zone.innerText();
    assert.match(texte, /Les services de CC des Services ouverts aux habitants de la commune\./);
    assert.match(texte, /Petite enfance/);
    assert.match(texte, /Maison de l’enfance, Servie B, à 13,\d km de la mairie/);
    assert.match(texte, /Itinérant \(service itinérant\)/);
    assert.match(texte, /Jours et horaires : renseignez-vous auprès du service\./);
    assert.equal(await zone.getByRole('link', { name: '02 38 00 00 00' }).getAttribute('href'), 'tel:0238000000');
    // Au clavier : Échap ferme le panneau.
    await mesurer(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.body.dataset.ecran);

    await page.goto(`${base}/servie-b/#services`);
    await page.locator('#services').getByText('Aucun service de l’intercommunalité n’est encore renseigné pour la commune.').waitFor();
    await contexte.close();
  });
}
