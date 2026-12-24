// E2E (T33, décision 0075) : un habitant de Bourg Ouest se trouve à Bourg Est.
// « Autour de moi » sur Déchets range les sites depuis sa position ; Marchés
// et Services réutilisent la même position sans la redemander (mémoire de la
// page) ; l’accueil n’affiche plus d’encart « Vous êtes à … » (décision 0080) ;
// hors du territoire, une fenêtre invite à en parler à sa mairie (décision 0088) ;
// un rechargement efface la position. Refus ⇒ la mairie, annoncé. Mobile et bureau ; clavier, axe, texte ≥ 12 px, cibles ≥ 24 px ;
// réseau externe coupé, commune du point simulée (jamais geo.api.gouv.fr).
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
const T = uid(8551); const A = uid(8561); const B = uid(8562);
const EST = { latitude: 47.9412, longitude: 1.9389 };
const OUEST = { latitude: 47.8012, longitude: 1.7034 };
const TOUS_LES_JOURS = [1, 2, 3, 4, 5, 6, 7].map((jour) => ({ jour, ouverture: '00:00', fermeture: '23:59' }));
const LOIN = { latitude: 46.0, longitude: 1.0 };
const trouverCommune = async (lat) => (lat < 47 ? { code_insee: '99889', nom: 'Bourg Lointain' }
  : lat > 47.9 ? { code_insee: '99886', nom: 'Bourg Est' } : { code_insee: '99885', nom: 'Bourg Ouest' });
// Annuaire simulé (décision 0077) : l’adresse de la mairie de Bourg Lointain.

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM marche WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM service_territoire WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM dechetterie WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000885', 'CC Autour de moi', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
                     ($1, $3, '99885', 'Bourg Ouest', 'autour-o', true, 'active', 47.80, 1.70), ($2, $3, '99886', 'Bourg Est', 'autour-e', true, 'active', 47.95, 1.95)
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO commune_preference (territoire_id, commune_id, rayon_evenements_km) VALUES ($1, $2, 15)
                   ON CONFLICT (commune_id) DO UPDATE SET rayon_evenements_km = 15`, [T, A]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/autour-o/', $1, $2, 'provisoire'), ('localhost', '/autour-e/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query(`INSERT INTO marche (territoire_id, commune_id, nom, lieu, jours, heure_debut, heure_fin) VALUES
                     ($1, $2, 'Marché de l’Ouest', 'Place de l’Ouest', '{1,2,3,4,5,6,7}', '00:00', '23:59'),
                     ($1, $3, 'Marché de l’Est', 'Place de l’Est', '{1,2,3,4,5,6,7}', '00:00', '23:59')`, [T, A, B]);
    const { rows: [s] } = await c.query(`INSERT INTO service_territoire (territoire_id, nom, categorie, description, statut)
                                          VALUES ($1, 'Relais emploi', 'emploi_demarches', '', 'publiee') RETURNING id`, [T]);
    await c.query(`INSERT INTO service_lieu (service_id, territoire_id, libelle, itinerant, latitude, longitude, ordre) VALUES
                     ($1, $2, 'Antenne de l’Ouest', false, 47.801, 1.701, 1), ($1, $2, 'Antenne de l’Est', false, 47.951, 1.951, 2)`, [s.id, T]);
    await c.query(`INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver) VALUES
                     ($1, 'Déchetterie de l’Ouest', 'Route de l’Ouest', 47.79, 1.69, $2, $2, '04-01', '10-01'),
                     ($1, 'Déchetterie de l’Est', 'Route de l’Est', 47.96, 1.96, $2, $2, '04-01', '10-01')`, [T, JSON.stringify(TOUS_LES_JOURS)]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null, trouverCommune }).listen(0);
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

// Compte les demandes de position faites par la page (la mémoire de la visite
// doit éviter d’en refaire une).
const compterDemandes = (contexte) => contexte.addInitScript(() => {
  window.demandesPosition = 0;
  const g = navigator.geolocation;
  const origine = g.getCurrentPosition.bind(g);
  g.getCurrentPosition = (...a) => { window.demandesPosition += 1; return origine(...a); };
});

for (const [largeur, nom] of [[390, 'mobile'], [1280, 'bureau']]) {
  test(`${nom} : Autour de moi sur Déchets, Marchés et Services, sans encart à l’accueil`, opts, async () => {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 }, geolocation: EST, permissions: ['geolocation'] });
    await couperReseauExterne(contexte);
    await compterDemandes(contexte);
    const page = await contexte.newPage();
    await page.goto(`${base}/autour-o/#dechets`);
    const dechets = page.locator('#dechets');
    await dechets.getByRole('heading', { name: 'Déchets', level: 2 }).waitFor();
    assert.equal(await dechets.getByRole('heading', { level: 3 }).first().innerText(), 'Déchetterie de l’Ouest', 'par défaut : celle de la mairie');
    assert.equal(await page.evaluate(() => window.demandesPosition), 0);

    // Autour de moi : la plus proche de vous, « Ma déchetterie » nommée, sans passer devant.
    await dechets.getByRole('button', { name: 'Autour de moi' }).click();
    await dechets.getByText('📍 La plus proche de vous', { exact: true }).waitFor();
    assert.equal(await page.locator('#ma-dechetterie-titre').innerText(), 'Déchetterie de l’Est');
    const texte = await dechets.innerText();
    assert.match(texte, /Déchetteries rangées de la plus proche à la plus loin de vous, à vol d’oiseau\. Seules les déchetteries du territoire sont connues\./);
    assert.match(texte, /Route de l’Est · à \d,\d km de vous/);
    assert.match(texte, /Déchetterie de l’Ouest \(ma déchetterie\)/);
    assert.equal(await dechets.getByRole('button', { name: 'Autour de moi' }).getAttribute('aria-pressed'), 'true');
    await mesurer(page);

    // Marchés, onglet du territoire : la même position, sans nouvelle demande.
    await page.goto(`${base}/autour-o/#marches`);
    const marches = page.locator('#marches');
    await marches.getByRole('tab', { name: 'CC Autour de moi' }).click();
    await marches.getByRole('button', { name: 'Autour de moi (15 km)' }).click();
    await marches.getByText(/^1 marché à 15 km de vous au plus, à vol d’oiseau\./).waitFor();
    assert.match(await marches.innerText(), /Marché de l’Est[\s\S]*Bourg Est, à \d,\d km de vous/);
    assert.doesNotMatch(await marches.locator('[role="tabpanel"]:not([hidden])').innerText(), /Marché de l’Ouest/, 'la commune de l’adresse est mesurée, à 25 km');
    await mesurer(page);

    // Services : l’antenne la plus proche de vous d’abord.
    await page.goto(`${base}/autour-o/#services`);
    const services = page.locator('#services');
    await services.getByRole('button', { name: 'Autour de moi' }).click();
    await services.getByText(/^Services rangés du plus proche au plus loin de vous/).waitFor();
    const lieux = await services.locator('ul.lieux li').allInnerTexts();
    assert.match(lieux[0], /Antenne de l’Est, à \d,\d km de vous/);
    assert.equal(await page.evaluate(() => window.demandesPosition), 1, 'une seule demande de position pour toute la visite');
    await mesurer(page);

    // Accueil : plus de bandeau « Vous êtes à … » (retiré, décision 0080).
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.body.dataset.ecran);
    assert.equal(await page.locator('#autour-ici').count(), 0, 'pas d’encart « Vous êtes à … »');
    assert.doesNotMatch(await page.locator('main').innerText(), /Vous êtes à/);
    // Rien n’est gardé sur le téléphone.
    // Horodatages retirés : « …T12:54:47.912Z » contient « 47.9 » sans être une position.
    const stocke = (await page.evaluate(() => JSON.stringify({ ...localStorage }))).replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '');
    assert.ok(!stocke.includes('47.9'), stocke);

    // Un rechargement efface la position : la page repart de la mairie.
    await page.reload();
    await page.goto(`${base}/autour-o/#dechets`);
    await dechets.getByRole('heading', { name: 'Déchets', level: 2 }).waitFor();
    assert.equal(await page.locator('#ma-dechetterie-titre').innerText(), 'Déchetterie de l’Ouest');
    assert.equal(await page.evaluate(() => window.demandesPosition), 0);
    await contexte.close();
  });
}

test('refus de la position ⇒ la mairie, annoncé ; dans le territoire, pas d’invitation', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 390, height: 900 }, geolocation: OUEST, permissions: ['geolocation'] });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  // Dans la commune de l’adresse : la position sert, mais aucune invitation.
  await page.goto(`${base}/autour-o/#sorties`);
  const sorties = page.locator('#sorties');
  const reponse = page.waitForResponse((r) => r.url().endsWith('/autour-o/api/autour'));
  await sorties.getByRole('button', { name: 'Autour de moi' }).click();
  await sorties.getByText(/^Sorties et événements dans un rayon de 15 km autour de vous/).waitFor();
  await sorties.getByText('Seuls les événements lus pour le territoire s’affichent : loin de lui, la liste peut être incomplète.').waitFor();
  assert.deepEqual(await (await reponse).json(), { commune: { nom: 'Bourg Ouest', territoire: true } });
  assert.equal(await page.locator('#hors-territoire').isVisible(), false, 'dans le territoire : pas d’invitation');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.body.dataset.ecran);

  // Refus (simulé : sans écran, Chromium laisse la demande en attente).
  await page.reload();
  await page.evaluate(() => { navigator.geolocation.getCurrentPosition = (_ok, ko) => ko({ code: 1, message: 'User denied Geolocation' }); });
  await page.goto(`${base}/autour-o/#services`);
  const services = page.locator('#services');
  await services.getByRole('button', { name: 'Autour de moi' }).click();
  await services.getByText('Position indisponible : distances depuis la mairie.').waitFor();
  assert.equal(await services.getByRole('button', { name: 'Autour de la mairie' }).getAttribute('aria-pressed'), 'true');
  assert.match(await services.innerText(), /Antenne de l’Ouest, à 0,\d km de la mairie/);
  await contexte.close();
});

for (const [largeur, nom] of [[390, 'mobile'], [1280, 'bureau']]) {
  test(`${nom} : hors du territoire, une fenêtre invite à en parler à sa mairie, une fois par visite`, opts, async () => {
    const ECRANS = ['dechets', 'marches', 'sorties', 'services', 'carburants', 'transports'];
    const autourDeMoi = async (page, id) => {
      await page.goto(`${base}/autour-o/#${id}`);
      const ecran = page.locator(`#${id}`);
      if (id === 'marches') await ecran.getByRole('tab', { name: 'CC Autour de moi' }).click();
      const moi = ecran.getByRole('button', { name: 'Autour de moi' });
      await moi.waitFor();
      assert.equal(await page.locator('#hors-territoire').isVisible(), false, `${id} : rien avant « Autour de moi »`);
      await moi.click();
      return ecran;
    };
    // Chaque écran, dans une visite neuve, ouvre la fenêtre.
    for (const id of ECRANS) {
      const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 }, geolocation: LOIN, permissions: ['geolocation'] });
      await couperReseauExterne(contexte);
      const page = await contexte.newPage();
      let demandes = 0;
      page.on('request', (r) => { if (r.url().endsWith('/autour-o/api/autour')) demandes += 1; });
      const ecran = await autourDeMoi(page, id);
      const fenetre = page.getByRole('dialog', { name: 'Bienvenue, vous êtes à Bourg Lointain !' });
      await fenetre.waitFor();
      if (id === 'dechets') {
        assert.match(await fenetre.innerText(), /en dehors du territoire de cette application, qui est celle de Bourg Ouest\.[\s\S]*Parlez-en à votre mairie/);
        const lien = fenetre.getByRole('link', { name: /Comment ça marche/ });
        assert.equal(await lien.getAttribute('href'), 'https://mairie-mezieres.github.io/mat-communes/proposer.html');
        assert.equal(await page.locator('a[href^="mailto:"][href*="subject="]').count(), 0, 'plus d’e-mail pré-rempli');
        await mesurer(page, '#hors-territoire');
        if (process.env.CAPTURES) await page.screenshot({ path: `${process.env.CAPTURES}/hors-territoire-${nom}.png` });
        // Échap ferme la fenêtre, pas l’écran ; ensuite plus rien de toute la visite.
        await page.keyboard.press('Escape');
        await fenetre.waitFor({ state: 'hidden' });
        assert.equal(await ecran.isVisible(), true, 'l’écran reste ouvert');
        await autourDeMoi(page, 'services');
        await page.getByText(/^Services rangés du plus proche/).waitFor();
        await page.reload();
        await autourDeMoi(page, 'sorties');
        await page.getByText(/^Sorties et événements dans un rayon/).waitFor();
        await page.waitForTimeout(500);
        assert.equal(await page.locator('#hors-territoire').isVisible(), false, 'une seule fois par visite');
        const stocke = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
        assert.ok(!stocke.includes('Lointain'), 'la commune du point n’est pas gardée');
        assert.equal(demandes, 1, 'déjà montrée : la commune du point n’est plus demandée');
      } else {
        await fenetre.getByRole('button', { name: 'Continuer ma visite' }).click();
        await fenetre.waitFor({ state: 'hidden' });
      }
      await contexte.close();
    }
  });
}
