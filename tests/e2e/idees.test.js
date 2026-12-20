// E2E (décision 0040) : boîte à idées, carte des signalements, vue générale.
// L’habitant propose une idée et la soutient (une fois par appareil) ; la
// mairie lui donne un statut et une réponse publique ; la carte montre le
// signalement localisé ; la vue générale compte la visite. Une autre commune
// ne voit rien de tout cela. axe sans violation, cibles ≥ 24 px.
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
const T = uid(6801); const A = uid(6811); const B = uid(6812); const U = uid(6841); const CAT = uid(6821);
const ADMIN = { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A };

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  for (const t of ['idee', 'statistique_jour', 'signalement', 'signalement_categorie']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000681', 'Territoire fictif idées', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99681', 'Idees A', 'idees-a', true, 'active'), ($2, $3, '99682', 'Idees B', 'idees-b', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'idees-6841@essai.invalid', 'Admin idées') ON CONFLICT (id) DO NOTHING`, [U]);
    await nettoyer(c);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/idees-a/', $1, $2, 'provisoire'), ('localhost', '/idees-b/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query('DELETE FROM signalement_categorie WHERE territoire_id = $1', [T]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, ordre) VALUES ($1, $2, $3, 'Voirie', 1)`, [CAT, T, A]);
    await c.query(`INSERT INTO signalement (territoire_id, commune_id, categorie_id, description, latitude, longitude, contact)
                   VALUES ($1, $2, $3, 'Nid de poule', 47.86, 1.78, 'secret@essai.invalid')`, [T, A, CAT]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerMail: async () => {}, envoyerPush: null, authentifier: async () => ADMIN }).listen(0);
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

async function mesurer(page, racine) {
  const m = await page.evaluate((r) => [...document.querySelectorAll(`${r} a, ${r} button, ${r} select, ${r} textarea, ${r} summary`)]
    .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.outerHTML.slice(0, 80)), racine);
  assert.deepEqual(m, []);
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), []);
}

test('idées, carte des signalements et vue générale', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/idees-a/#idees`);
  await page.getByRole('heading', { name: 'Vos idées' }).waitFor();
  await page.getByRole('group', { name: 'Thème' }).getByRole('button', { name: 'Voirie' }).click();
  await page.getByLabel('Votre idée').fill('Un abri vélo devant la mairie');
  await page.getByRole('button', { name: 'Proposer mon idée' }).click();
  await page.getByText('Merci : votre idée est publiée.').waitFor();
  const soutien = page.getByRole('button', { name: /Je soutiens/ });
  await soutien.click();
  await page.getByRole('button', { name: 'Je soutiens (1)' }).waitFor();
  assert.equal(await soutien.getAttribute('aria-pressed'), 'true');
  assert.ok(await soutien.isDisabled(), 'un seul soutien par appareil');
  await mesurer(page, '#idees');
  // Tri comme MAT : « Mes idées » ne garde que celles déposées depuis cet appareil.
  await page.getByRole('button', { name: 'Mes idées' }).click();
  assert.match(await page.locator('#idees .liste-idees').innerText(), /Un abri vélo/);

  // Carte : le signalement localisé est dessiné, sans son contact.
  await page.evaluate(() => { location.hash = 'signaler'; });
  await page.locator('#signaler .leaflet-interactive').first().waitFor();
  assert.equal(await page.locator('#signaler .leaflet-interactive').count(), 1);
  assert.match(await page.locator('#signaler .legende-carte').innerText(), /Reçu : 1/);
  const carte = await (await page.request.get(`${base}/idees-a/api/signalements/carte`)).json();
  assert.equal(carte.points.length, 1);
  assert.ok(!JSON.stringify(carte).includes('secret@'), 'ni contact ni description');
  assert.ok(!JSON.stringify(carte).includes('Nid de poule'));

  // Cloisonnement : la commune B ne voit ni l’idée ni le signalement.
  assert.deepEqual((await (await page.request.get(`${base}/idees-b/api/idees`)).json()).idees, []);
  assert.deepEqual((await (await page.request.get(`${base}/idees-b/api/signalements/carte`)).json()).points, []);
  assert.equal((await page.request.post(`${base}/idees-a/api/stats`, { data: { cle: 'nimporte' } })).status(), 400);

  // Console : la vue générale compte la visite et l’idée à traiter.
  const admin = await contexte.newPage();
  await admin.goto(`${base}/idees-a/admin`);
  await admin.getByRole('tab', { name: 'Vue générale' }).click();
  await admin.getByRole('heading', { name: 'Vue générale' }).waitFor();
  assert.match(await admin.locator('#onglet-tableau .chapeau').innerText(), /1 visite aujourd’hui/);
  assert.equal(await admin.locator('#onglet-tableau .chiffres.illustres > li').count(), 7, 'tuiles illustrées, comme l’intercommunalité');
  // Téléphone : rien ne dépasse en largeur.
  await admin.setViewportSize({ width: 390, height: 844 });
  assert.equal(await admin.evaluate(() => document.documentElement.scrollWidth), 390);
  await admin.getByText('1 idée sans réponse').waitFor();
  await mesurer(admin, 'main');

  // La mairie répond ; l’habitant voit le statut et la réponse.
  await admin.getByRole('tab', { name: 'Idées' }).click();
  await admin.getByText('Répondre ou changer le statut').click();
  await admin.getByLabel('Statut').selectOption('retenue');
  await admin.getByLabel('Réponse de la mairie (publique)').fill('Prévu au printemps.');
  await admin.getByRole('button', { name: 'Enregistrer' }).click();
  await admin.getByText('Idée mise à jour.').waitFor();
  await page.goto(`${base}/idees-a/#idees`);
  await page.reload();
  await page.locator('#idees .statut-retenue').waitFor();
  assert.match(await page.locator('#idees .reponse-mairie').innerText(), /Prévu au printemps/);

  // Signalements : carte et catégories dans la console.
  await admin.getByRole('tab', { name: 'Signalements' }).click();
  await admin.locator('#onglet-signalements .leaflet-interactive').first().waitFor();
  await admin.getByRole('heading', { name: 'Catégories proposées aux habitants' }).waitFor();
  assert.ok(await admin.getByRole('button', { name: 'Enregistrer les catégories' }).isDisabled(), 'grisé sans modification');
  await mesurer(admin, 'main');
  await contexte.close();
});
