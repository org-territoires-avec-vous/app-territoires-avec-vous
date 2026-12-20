// E2E (T27, décision 0057) : la mairie de A saisit un marché dans sa console et
// annule la date de demain avec un motif ; l’habitant de A le voit dans « Marchés »
// (plan du site) sous « Aujourd’hui » et, « annulé », sous « Demain » ; dans
// l’onglet du territoire, le marché de B porte sa commune et sa distance, et
// « Autour de nous » nomme le marché dont la distance est inconnue. Mobile et
// bureau ; clavier, axe, texte ≥ 12 px, cibles ≥ 24 px ; réseau externe coupé.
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
import { ajouterJours, dateParis } from '../../lib/marches.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(6701); const A = uid(6711); const B = uid(6712); const C = uid(6713); const U = uid(6791);
const MAIRIE_A = { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A };
// Mêmes identifiants que tests/db/marches.test.js : le SIREN des marchés proposés est unique en base.
const TP = uid(8903); const P = uid(8915);
const MAIRIE_P = { utilisateur_id: U, role: 'admin_commune', territoire_id: TP, commune_id: P };

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  for (const t of [T, TP]) {
    await c.query('DELETE FROM marche WHERE territoire_id = $1', [t]);
    await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [t]);
  }
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000671', 'CC des Marchés', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '200070183', 'CC Marchés proposés', true) ON CONFLICT (id) DO NOTHING`, [TP]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude)
                   VALUES ($1, $2, '99895', 'Beaugency', 'marche-p', true, 'active', 47.78, 1.63) ON CONFLICT (id) DO NOTHING`, [P, TP]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/marche-p/', $1, $2, 'provisoire')`, [TP, P]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
                     ($1, $4, '99671', 'Marchande A', 'marchande-a', true, 'active', 47.8, 1.7),
                     ($2, $4, '99672', 'Marchande B', 'marchande-b', true, 'active', 47.9, 1.8),
                     ($3, $4, '99673', 'Marchande C', 'marchande-c', true, 'active', NULL, NULL)
                   ON CONFLICT (id) DO NOTHING`, [A, B, C, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'marches-6791@essai.invalid', 'Admin marchés') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/marchande-a/', $1, $2, 'provisoire')`, [T, A]);
    await c.query(`INSERT INTO marche (territoire_id, commune_id, nom, lieu, jours, heure_debut, heure_fin) VALUES
                     ($1, $2, 'Marché de B', 'Halle', '{1,2,3,4,5,6,7}', '16:00', '19:00'),
                     ($1, $3, 'Marché de C', 'Mail', '{1,2,3,4,5,6,7}', '07:30', '12:00')`, [T, B, C]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null,
    authentifier: async (req) => {
      if (req.originalUrl.startsWith('/marchande-a/admin') || req.originalUrl.startsWith('/marchande-a/api/admin')) return MAIRIE_A;
      if (req.originalUrl.startsWith('/marche-p/admin') || req.originalUrl.startsWith('/marche-p/api/admin')) return MAIRIE_P;
      return null;
    } }).listen(0);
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

const demain = ajouterJours(dateParis(), 1);

test('console de la mairie : un marché saisi, la date de demain annulée avec un motif', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/marchande-a/admin#onglet-marches`);
  const p = page.locator('#onglet-marches');
  await p.getByRole('heading', { name: 'Marchés', level: 2 }).waitFor();
  await p.getByText('Aucun marché.').waitFor();
  await p.getByText('Ajouter un marché').click();
  const f = p.locator('form').first();
  await f.getByLabel('Nom du marché').fill('Marché du bourg');
  await f.getByLabel('Lieu', { exact: true }).fill('Place de la mairie');
  for (const j of ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche']) await f.getByLabel(j).check();
  await f.getByLabel('Heure de début').fill('08:00');
  await f.getByLabel('Heure de fin').fill('12:30');
  await mesurer(page, 'main');
  await f.getByRole('button', { name: 'Enregistrer le marché' }).click();
  await page.getByText('Marché enregistré.').waitFor();
  await p.getByText('lundi, mardi, mercredi, jeudi, vendredi, samedi, dimanche · 08:00–12:30 · toute l’année · affiché').waitFor();
  await p.getByText('Annuler une date').click();
  await p.getByLabel('Date à annuler').fill(demain);
  await p.getByLabel('Motif (affiché aux habitants)').fill('Brocante sur la place');
  await p.getByRole('button', { name: 'Annuler cette date' }).click();
  await page.getByText('Date annulée.').waitFor();
  await p.getByRole('button', { name: /^Rétablir le / }).waitFor();
  await mesurer(page, 'main');
  await contexte.close();
});

for (const [largeur, nom] of [[390, 'mobile'], [1280, 'bureau']]) {
  test(`${nom} : l’habitant voit aujourd’hui, demain annulé, et le territoire avec distances`, opts, async () => {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 } });
    await couperReseauExterne(contexte);
    const page = await contexte.newPage();
    await page.goto(`${base}/marchande-a/plan-du-site`);
    await page.getByRole('link', { name: 'Marchés' }).click();
    const zone = page.locator('#marches');
    await zone.getByRole('heading', { name: 'Marchés', level: 2 }).waitFor();
    const commune = zone.locator('[role=tabpanel]').first();
    await commune.getByRole('heading', { name: 'Aujourd’hui', level: 3 }).waitFor();
    const texte = await commune.innerText();
    assert.match(texte, /Aujourd’hui\s+Marché du bourg\s+De 8 h à 12 h 30/);
    assert.match(texte, /Demain\s+Marché du bourg\s+De 8 h à 12 h 30\s+Annulé ce jour-là : Brocante sur la place/);
    assert.match(texte, /Cette semaine\s+Marché du bourg\s+[A-Z][a-z]+ \d+ [a-zé]+, de 8 h à 12 h 30/);
    assert.doesNotMatch(texte, /Marché de B/, 'Ma commune : seulement ses marchés');
    await mesurer(page);

    // Onglet du territoire, au clavier (flèche droite).
    await zone.getByRole('tab', { name: 'Ma commune' }).focus();
    await page.keyboard.press('ArrowRight');
    const terr = zone.locator('[role=tabpanel]:not([hidden])');
    await terr.getByText('Marché de B').first().waitFor();
    const t = await terr.innerText();
    assert.match(t, /Marchande B, à 13,\d km/);
    assert.match(t, /Marchande A \(ma commune\)/);
    await terr.getByRole('button', { name: /Autour de nous/ }).click();
    await terr.getByText('2 marchés. 1 dont la distance est inconnue : voir « Tout le territoire ».').waitFor();
    assert.doesNotMatch(await terr.innerText(), /Marché de C/);
    await mesurer(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.body.dataset.ecran);
    await contexte.close();
  });
}

test('marchés de l’office de tourisme : proposés, ajoutés en un clic, affichés avec leur source', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/marche-p/admin#onglet-marches`);
  const p = page.locator('#onglet-marches');
  await p.getByRole('heading', { name: 'Proposés par l’office de tourisme (3)', level: 3 }).waitFor();
  await mesurer(page, 'main');
  await p.getByRole('button', { name: 'Ajouter « Marché du mardi » (Quartier Garambault)' }).click();
  await page.getByText('« Marché du mardi » ajouté.').waitFor();
  await p.getByRole('heading', { name: 'Proposés par l’office de tourisme (2)', level: 3 }).waitFor();
  await p.getByText('mardi · 08:00–12:00 · toute l’année · affiché · source : Office de tourisme des Terres du Val de Loire').waitFor();

  await page.goto(`${base}/marche-p/plan-du-site`);
  await page.getByRole('link', { name: 'Marchés' }).click();
  const zone = page.locator('#marches');
  const lien = zone.getByRole('link', { name: 'Office de tourisme des Terres du Val de Loire (nouvelle fenêtre)' }).first();
  await lien.waitFor();
  assert.equal(await lien.getAttribute('href'), 'https://www.tourisme-terresduvaldeloire.fr/marches/');
  assert.match(await zone.locator('p.marche-source').first().innerText(), /^Source : Office de tourisme des Terres du Val de Loire \(nouvelle fenêtre\) \(relevé le 13 décembre 2026\)$/);
  await mesurer(page);
  await contexte.close();
});
