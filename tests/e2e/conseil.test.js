// E2E (T32, décision 0070) : la mairie reprend la liste du Répertoire national
// des élus dans sa console, complète une délégation et crée une commission ;
// l’habitant ouvre « Conseil municipal » depuis « Contacter la mairie » (comme
// MAT) et depuis le plan du site, voit la grille (initiales sans photo) et la
// fiche d’un élu (fonction, délégation, commissions par rôle), qui se ferme à
// Échap en rendant le focus. Mobile et bureau ; clavier, axe, texte ≥ 12 px,
// cibles ≥ 24 px ; réseau externe coupé.
import { readFileSync } from 'node:fs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { creerStockage } from '../../lib/s3.js';
import { couperReseauExterne } from './reseau.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(3401); const A = uid(3411); const U = uid(3491);
const MAIRIE = { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A };
const stockage = creerStockage({ endpoint: 'https://s3.essai.invalid', region: 'fr-par', bucket: 'b', cle: 'k', secret: 's' });

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  for (const t of ['conseil_elu', 'conseil_commission', 'media', 'commune_fiche']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000341', 'CC du Conseil', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99341', 'Conseil E2E', 'conseil-e2e', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'conseil-3491@essai.invalid', 'Admin conseil') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/conseil-e2e/', $1, $2, 'provisoire')`, [T, A]);
    await c.query('INSERT INTO commune_fiche (commune_id, territoire_id, elus, provenance) VALUES ($1, $2, $3, $4)', [A, T, JSON.stringify([
      { nom: 'PETIT', prenom: 'Léa', fonction: 'Maire' },
      { nom: 'MARTIN', prenom: 'Jules', fonction: '1er adjoint au maire' },
      { nom: 'BERNARD', prenom: 'Ana', fonction: null },
    ]), JSON.stringify({ elus: { source: 'rne', libelle: 'Répertoire national des élus', lu_le: '2026-12-01T08:00:00Z', etat: 'a_verifier' } })]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, stockage, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null,
    authentifier: async (req) => (req.originalUrl.startsWith('/conseil-e2e/admin') || req.originalUrl.startsWith('/conseil-e2e/api/admin') ? MAIRIE : null) }).listen(0);
  base = `http://localhost:${serveur.address().port}/conseil-e2e/`;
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

test('console : liste du RNE reprise, délégation complétée, commission créée', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}admin#onglet-conseil`);
  const p = page.locator('#onglet-conseil');
  await p.getByRole('heading', { name: 'Conseil municipal', level: 2 }).waitFor();
  await p.getByText('Aucun élu pour le moment.').waitFor();
  assert.match(await p.innerText(), /3 élu\(s\) du répertoire ne figurent pas encore dans votre liste .*: Léa PETIT, Jules MARTIN, Ana BERNARD/);
  await mesurer(page, 'main');
  await p.getByRole('button', { name: 'Ajouter ces 3 élu(s)' }).click();
  await page.getByText('Élus du répertoire ajoutés.').waitFor();
  await p.getByRole('heading', { name: 'Élus (3)', level: 3 }).waitFor();
  assert.equal(await p.getByRole('button', { name: /^Ajouter ces/ }).count(), 0, 'plus rien à reprendre');

  // Délégation de Léa PETIT ; sans fichier, l’accord n’est pas exigé.
  const lea = p.locator('ul.lignes > li', { hasText: 'Léa PETIT' });
  await lea.getByText('Modifier').click();
  await lea.getByLabel('Délégation (facultative)').fill('Finances et achats');
  await lea.getByRole('button', { name: 'Enregistrer les modifications' }).click();
  await page.getByText('« Léa PETIT » mis à jour.').waitFor();
  await p.getByText('Maire · Finances et achats · sans photo · repris du répertoire').waitFor();

  // Commission : Léa la préside, Ana en est membre.
  await p.getByText('Ajouter une commission ou une représentation').click();
  const f = p.locator('form', { has: page.getByLabel('Nom de la commission ou de l’organisme') }).last();
  await f.getByLabel('Nom de la commission ou de l’organisme').fill('Finances');
  await f.getByLabel('Léa PETIT').selectOption('president');
  await f.getByLabel('Ana BERNARD').selectOption('membre');
  await mesurer(page, 'main');
  await f.getByRole('button', { name: 'Enregistrer la commission' }).click();
  await page.getByText('Commission enregistrée.').waitFor();
  await p.getByText('Léa PETIT (présidence), Ana BERNARD (membre)').waitFor();
  await contexte.close();
});

for (const [largeur, nom] of [[390, 'mobile'], [1280, 'bureau']]) {
  test(`${nom} : l’habitant ouvre le conseil depuis la mairie, puis la fiche d’un élu`, opts, async () => {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 } });
    await couperReseauExterne(contexte);
    const page = await contexte.newPage();
    await page.goto(`${base}#mairie`);
    await page.locator('#mairie').getByRole('link', { name: 'Conseil municipal : vos élus' }).click();
    const zone = page.locator('#conseil');
    await zone.getByRole('heading', { name: 'Conseil municipal', level: 2 }).waitFor();
    const vignettes = zone.locator('.trombi-grille button');
    await vignettes.first().waitFor();
    // Nom lu par un lecteur d’écran : fonction, prénom, nom (les initiales sont décoratives).
    const noms = ['Maire Léa PETIT', '1er adjoint au maire Jules MARTIN', 'Membre du conseil municipal Ana BERNARD'];
    for (const [i, n] of noms.entries()) assert.equal(await vignettes.nth(i).getAttribute('class'), await zone.getByRole('button', { name: n, exact: true }).getAttribute('class'), n);
    assert.deepEqual(await vignettes.evaluateAll((l) => l.map((b) => b.querySelector('.trombi-nom').innerText.replace(/\s+/g, ' '))), ['Léa PETIT', 'Jules MARTIN', 'Ana BERNARD']);
    assert.equal(await zone.locator('.trombi-initiales').first().innerText(), 'LP', 'sans photo : les initiales');
    await mesurer(page);

    await vignettes.first().focus();
    await page.keyboard.press('Enter');
    const fiche = page.getByRole('dialog', { name: 'Léa PETIT' });
    await fiche.waitFor();
    const texte = await fiche.innerText();
    assert.match(texte, /Léa PETIT\s+Maire\s+.*Finances et achats/s);
    assert.match(texte, /1 participation\s+.*Présidence\s+Finances/is);
    assert.doesNotMatch(texte, /\d+ ans|mandat|profession/i, 'ni âge, ni mandats, ni profession (décision 0070)');
    await mesurer(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#fiche-elu[open]'));
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.includes('Léa')), true, 'le focus revient à la vignette');
    assert.equal(await page.evaluate(() => document.body.dataset.ecran), 'conseil', 'Échap ferme la fiche, pas l’écran');
    await contexte.close();
  });
}

test('plan du site : l’écran « Conseil municipal » y figure, sans tuile à l’accueil', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}plan-du-site`);
  await page.getByRole('link', { name: 'Conseil municipal' }).click();
  await page.locator('#conseil .trombi-grille').waitFor();
  await contexte.close();
});
