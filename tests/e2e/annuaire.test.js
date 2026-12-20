// E2E (T31, décision 0068) : la mairie relance la lecture de sa page
// d’associations et de Sirene depuis sa console, masque une fiche avec un
// motif ; l’habitant voit les associations (recherche) et les entreprises par
// activité, mobile et bureau ; une commune sans site voit l’absence nommée.
// Clavier, axe, texte ≥ 12 px, cibles ≥ 24 px ; réseau externe coupé (le site
// communal et Sirene sont simulés côté serveur).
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
import { ACCUEIL, SIRENE } from '../fixtures/annuaire.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(6771); const A = uid(6781); const B = uid(6782); const U = uid(6791);
const MAIRIE_A = { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A };
const SITE = 'https://www.annuaire-e2e.invalid/';

// Douze associations : au-delà de dix, l’écran propose une recherche.
const PAGE = `<html><head><title>Vie associative</title></head><body><main><h1>Vie associative</h1><ul>
${Array.from({ length: 12 }, (_, i) => `<li><strong>Association n°${i + 1}</strong> – activité ${i + 1}</li>`).join('\n')}
</ul></main></body></html>`;
async function fetchAnnuaire(adresse) {
  const u = new URL(adresse);
  if (u.hostname === 'recherche-entreprises.api.gouv.fr') {
    return new Response(JSON.stringify(SIRENE).replaceAll('"99601"', '"99781"'), { headers: { 'content-type': 'application/json' } });
  }
  const html = u.pathname === '/vie-associative/' ? PAGE : u.pathname === '/' ? ACCUEIL : '<html><body><main><h1>Autre</h1></main></body></html>';
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}

let pool; let serveur; let navigateur; let base;
const mails = [];
async function nettoyer(c) {
  for (const tb of ['annuaire_evenement', 'annuaire_demande', 'annuaire_complement']) await c.query(`DELETE FROM ${tb} WHERE territoire_id = $1`, [T]);
  await c.query('DELETE FROM annuaire_masque WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM annuaire_fiche WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM commune_preference WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM commune_fiche WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000677', 'CC de l’Annuaire', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99781', 'Annuaire A', 'annuaire-a', true, 'active'), ($2, $3, '99782', 'Annuaire B', 'annuaire-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'annuaire-6791@essai.invalid', 'Admin annuaire') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query('INSERT INTO commune_fiche (commune_id, territoire_id, site_internet) VALUES ($1, $2, $3)', [A, T, SITE]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/annuaire-a/', $1, $2, 'provisoire'), ('localhost', '/annuaire-b/', $1, $3, 'provisoire')`, [T, A, B]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, envoyerMail: async (m) => { mails.push(m); }, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null,
    fetchAnnuaire, lookupAnnuaire: async () => [{ address: '203.0.113.10', family: 4 }], limiteAnnuaire: () => true,
    authentifier: async (req) => (req.originalUrl.startsWith('/annuaire-a/admin') || req.originalUrl.startsWith('/annuaire-a/api/admin') ? MAIRIE_A : null) }).listen(0);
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

test('console de la mairie : lire, puis masquer une fiche avec un motif', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/annuaire-a/admin#onglet-annuaire`);
  const p = page.locator('#onglet-annuaire');
  await p.getByRole('heading', { name: 'Annuaire', level: 2 }).waitFor();
  await p.getByText(`Site de la mairie : ${SITE}`).waitFor();
  await p.getByRole('button', { name: 'Lire les associations maintenant' }).click();
  await p.getByText('Associations : 12 affichée(s), 0 masquée(s)').waitFor();
  await p.getByText(`Page lue : ${SITE}vie-associative/`).waitFor();
  await p.getByRole('button', { name: 'Lire les entreprises maintenant' }).click();
  await p.getByText('Entreprises : 3 affichée(s), 0 masquée(s)').waitFor();
  // L’onglet est rechargé avant que le message ne s’affiche : on attend la fin.
  await page.waitForFunction(() => document.getElementById('annuaire-etat')?.textContent === 'Lecture terminée.');
  const ligne = p.locator('li', { hasText: 'Masquer « Association n°3 »' });
  await ligne.getByText('Masquer « Association n°3 »').click();
  await ligne.getByLabel('Motif (visible de la mairie seulement)').waitFor();
  await ligne.getByLabel('Motif (visible de la mairie seulement)').fill('Association dissoute');
  await mesurer(page, 'main');
  await ligne.getByRole('button', { name: 'Masquer' }).click();
  await page.getByText('« Association n°3 » masqué.').waitFor();
  await p.getByText('Associations : 11 affichée(s), 1 masquée(s)').waitFor();
  await p.getByText('Association dissoute', { exact: false }).first().waitFor();
  await mesurer(page, 'main');
  await contexte.close();
});

for (const [largeur, nom] of [[390, 'mobile'], [1280, 'bureau']]) {
  test(`${nom} : associations (recherche) et entreprises par activité ; une commune sans site le dit`, opts, async () => {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 } });
    await couperReseauExterne(contexte);
    const page = await contexte.newPage();
    await page.goto(`${base}/annuaire-a/plan-du-site`);
    await page.getByRole('link', { name: 'Associations' }).click();
    const za = page.locator('#associations');
    await za.getByRole('heading', { name: 'Associations', level: 2 }).waitFor();
    await za.getByRole('heading', { name: 'Association n°1', exact: true, level: 3 }).waitFor();
    assert.equal(await za.locator('article').count(), 11, 'la fiche masquée n’apparaît pas');
    assert.equal(await za.getByRole('link', { name: 'Page des associations sur le site de la commune' }).getAttribute('href'), `${SITE}vie-associative/`);
    await za.getByLabel('Rechercher une association').fill('n°1');
    await za.getByText('4 résultats').waitFor();
    assert.equal(await za.locator('article:visible').count(), 4); // n°1, n°10, n°11, n°12
    await mesurer(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.body.dataset.ecran);

    await page.goto(`${base}/annuaire-a/plan-du-site`);
    await page.getByRole('link', { name: 'Entreprises et services' }).click();
    const ze = page.locator('#entreprises');
    // Secteurs repliés : on les voit tous, avec leur nombre ; on ouvre celui qu’on cherche.
    const restauration = ze.locator('details.secteur-annuaire', { has: page.getByRole('heading', { name: 'Restauration et hébergement', level: 3 }) });
    await restauration.waitFor();
    assert.equal(await restauration.evaluate((d) => d.open), false, 'replié par défaut');
    assert.match(await restauration.locator(':scope > summary').innerText(), /1 fiche/);
    assert.equal(await ze.getByRole('heading', { name: 'LA TABLE', level: 4 }).isVisible(), false);
    await restauration.locator(':scope > summary').click();
    await ze.getByRole('heading', { name: 'LA TABLE', level: 4 }).waitFor();
    assert.equal(await ze.locator('article', { has: page.getByRole('heading', { name: 'LA TABLE' }) }).locator('.activite-annuaire').innerText(), 'Restauration');
    const secteurs = await ze.locator('h3').allInnerTexts();
    assert.deepEqual(secteurs, [...secteurs].sort((a, b) => a.localeCompare(b, 'fr')), 'secteurs dans l’ordre alphabétique');
    assert.match(await ze.innerText(), /d’après le répertoire Sirene de l’Insee \(lu le/);
    assert.doesNotMatch(await ze.innerText(), /EXEMPLE|SCI|HOLDING/);
    await mesurer(page);

    await page.goto(`${base}/annuaire-b/#associations`);
    await page.locator('#associations').getByText('La liste des associations n’est pas encore publiée par la mairie.').waitFor();
    await contexte.close();
  });
}

test('mobile : « C’est mon association » complète la fiche ; « Votre association n’y est pas ? » la publie', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  const email = `asso-${Date.now()}@essai.invalid`;
  const code = () => /([0-9]{3}) ([0-9]{3})/.exec(mails.at(-1).texte).slice(1).join('');
  await page.goto(`${base}/annuaire-a/#associations`);
  const carte = page.locator('#associations article', { has: page.getByRole('heading', { name: 'Association n°2', exact: true }) });
  await carte.getByText('C’est mon association').click();
  await carte.getByLabel('Numéro RNA de l’association (commence par W)').fill('W451000002');
  await carte.getByLabel('Présentation (facultatif)').fill('Randonnées le dimanche matin.');
  await carte.getByLabel('Votre adresse e-mail, pour recevoir le code').fill(email);
  await mesurer(page);
  await carte.getByRole('button', { name: 'Recevoir le code' }).click();
  await carte.getByText(/Un code a été envoyé à a…@essai\.invalid/).waitFor();
  assert.equal(mails.at(-1).a, email);
  await carte.getByLabel('Code reçu par e-mail (6 chiffres)').fill(code());
  await carte.getByRole('button', { name: 'Valider' }).click();
  await carte.getByText('C’est fait : la fiche est complétée.').waitFor();
  const apres = page.locator('#associations article', { has: page.getByRole('heading', { name: 'Association n°2', exact: true }) });
  await apres.getByText('Complété par l’association.').waitFor();
  await apres.getByText('Randonnées le dimanche matin.').waitFor();
  await mesurer(page);

  await page.goto(`${base}/annuaire-b/#associations`);
  const zb = page.locator('#associations');
  await zb.getByText('Votre association n’y est pas ?').click();
  await zb.getByLabel('Numéro RNA de l’association (commence par W)').fill('W451000077');
  await zb.getByLabel('Nom de l’association').fill('Les Amis du Four');
  await zb.getByLabel('Votre adresse e-mail, pour recevoir le code').fill(email);
  await zb.getByRole('button', { name: 'Recevoir le code' }).click();
  await zb.getByText(/Un code a été envoyé/).waitFor(); // avant de lire le mail : code() est évalué tout de suite
  await zb.getByLabel('Code reçu par e-mail (6 chiffres)').fill(code());
  await zb.getByRole('button', { name: 'Valider' }).click();
  await zb.getByRole('heading', { name: 'Les Amis du Four', level: 3 }).waitFor();
  await zb.getByText('Déclarée par l’association.').waitFor();
  await mesurer(page);
  await contexte.close();
});
