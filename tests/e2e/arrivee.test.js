// E2E (T20) : le parcours d’arrivée dans la console, du premier écran à
// l’activation, puis le kit de lancement. axe sans violation, cibles ≥ 24 px.
// Chromium réel, réseau externe coupé, session simulée.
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
const T = uid(5901); const A = uid(5911); const U1 = uid(5941); const U2 = uid(5942);
const ADMIN = { utilisateur_id: U1, role: 'admin_commune', territoire_id: T, commune_id: A };

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  for (const t of ['arrivee_etape', 'commune_arrivee', 'signalement_categorie', 'commune_fiche', 'commune_identite', 'role_attribution']) {
    await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
  }
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
  await c.query(`UPDATE commune SET statut = 'en_arrivee' WHERE territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000591', 'Territoire fictif arrivée', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99591', 'Parcours A', 'parcours-a', true, 'en_arrivee')
                   ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'parcours-5941@essai.invalid', 'Admin 1'), ($2, 'parcours-5942@essai.invalid', 'Admin 2')
                   ON CONFLICT (id) DO NOTHING`, [U1, U2]);
    await nettoyer(c);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/parcours-a/', $1, $2, 'provisoire')`, [T, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, authentifier: async () => ADMIN, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerMail: async () => {} }).listen(0);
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

test('parcours d’arrivée dans la console, jusqu’à l’activation et au kit', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 375, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/parcours-a/admin#onglet-arrivee`);
  const zone = page.locator('#arrivee');
  await zone.getByRole('heading', { name: 'Mise en service de l’application' }).waitFor();
  assert.match(await zone.innerText(), /Statut : en arrivée/);
  assert.match(await zone.innerText(), /Étapes obligatoires restantes : 5/);

  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => v.id), []);
  const petites = await page.evaluate(() => [...document.querySelectorAll('button, input, select, textarea, a')]
    .filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 24).map((e) => e.textContent.trim().slice(0, 30)));
  assert.deepEqual(petites, []);

  // Refus lisible quand la condition manque.
  const etape = (n) => zone.locator('ol.etapes > li').nth(n);
  await etape(2).getByRole('button', { name: 'Valider cette étape' }).click();
  await zone.getByText('Impossible : 0 administrateur(s) sur 2.').waitFor();

  // Les autres écrans de la console ont enregistré le reste.
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO commune_identite (commune_id, territoire_id, nom_app, nom_court, palette) VALUES ($1, $2, 'Parcours A Avec Toi', 'Parcours A', 'bleu')`, [A, T]);
    await c.query(`INSERT INTO role_attribution (utilisateur_id, role, territoire_id, commune_id) VALUES ($1, 'admin_commune', $3, $4), ($2, 'admin_commune', $3, $4)`, [U1, U2, T, A]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, telephone, provenance) VALUES ($1, $2, '01 02 03 04 05', '{"telephone":{"etat":"verifiee"}}')`, [A, T]);
    await c.query(`INSERT INTO signalement_categorie (territoire_id, commune_id, libelle, ordre, destinataires) VALUES ($1, $2, 'Voirie', 1, '{voirie@parcours.essai.invalid}')`, [T, A]);
  });
  for (const n of [0, 1, 2, 3, 7]) {
    await etape(n).getByRole('button', { name: 'Valider cette étape' }).click();
    await zone.getByText('Étape validée.').waitFor();
    assert.match(await etape(n).innerText(), /Validée le/);
  }
  // Reprise : rechargée, la page garde les étapes validées.
  await page.reload();
  await zone.getByText('Toutes les étapes obligatoires sont faites.').waitFor();

  await zone.getByLabel('Date de lancement auprès des habitants').fill('2027-03-01');
  await zone.getByRole('button', { name: 'Enregistrer la date' }).click();
  await zone.getByText('J-30, samedi 30 janvier 2027 : Réunion de lancement (30 minutes)').waitFor();

  await zone.getByRole('button', { name: 'Terminer l’arrivée' }).click();
  await zone.getByText('Arrivée terminée : l’application est active.').waitFor();
  assert.match(await zone.innerText(), /Statut : active/);

  await zone.getByRole('button', { name: 'Préparer le kit de lancement' }).click();
  await zone.getByRole('img', { name: /QR code de l’adresse/ }).waitFor();
  assert.match(await zone.getByLabel('Article pour le bulletin municipal').inputValue(), /Depuis le lundi 1 mars 2027, la commune de Parcours A/);
  assert.ok(await zone.getByRole('link', { name: 'Télécharger l’affiche à imprimer' }).isVisible());
  await contexte.close();
});
