// E2E (T23) : version bureau. La même page, mise en page dédiée au-delà de
// 1024 px ; mêmes écrans à 375 et 1280 px (liste contrôlée), axe sans violation,
// texte ≥ 12 px, cibles ≥ 24 px, repères ; au bureau, la mise en page de MAT
// (décision 0074) et l’écart de hauteur entre ses trois colonnes plafonné à
// 25 % (leçon ADR-0049 de MAT). Chaque écran
// s’ouvre par son adresse (#ancre, décision 0033). Deux communes fictives,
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
const T = uid(5801); const A = uid(5811); const B = uid(5812);
// Les écrans du pilote : à chaque largeur, chacun doit être visible.
const ECRANS = [['actualites', 'Actualités'], ['agenda', 'Agenda'], ['mairie', 'Ma mairie'], ['signaler', 'Signalement citoyen'], ['services', 'Services du territoire'], ['marches', 'Marchés'], ['sorties', 'Événements'], ['carburants', 'Carburants'], ['transports', 'Bus et trains']];
const HORAIRES = [{ du: 'Lundi', au: 'Vendredi', plages: [{ debut: '08:30', fin: '12:00' }, { debut: '14:00', fin: '17:30' }], commentaire: null }];

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM publication WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM commune_fiche WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000581', 'Territoire fictif bureau', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99581', 'Bureau A', 'bureau-a', true, 'active'), ($2, $3, '99582', 'Bureau B', 'bureau-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ('localhost', '/bureau-a/', $1, $2, 'provisoire'), ('localhost', '/bureau-b/', $1, $3, 'provisoire')`, [T, A, B]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, adresse_mairie, telephone, email, horaires) VALUES
                     ($1, $2, '1 place de la Mairie, 99581 Bureau A', '01 02 03 04 05', 'mairie@bureau-a.essai.invalid', $3)`, [A, T, JSON.stringify(HORAIRES)]);
    for (const [commune, n] of [[A, 4], [B, 1]]) {
      for (let i = 1; i <= n; i += 1) {
        await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, statut, publie_le) VALUES ($1, $2, 'commune', 'actualite', $3, 'Les détails sont affichés en mairie.', 'publiee', now())`, [T, commune, `Actualité ${i}`]);
        await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, lieu, debut, statut, publie_le) VALUES ($1, $2, 'commune', 'evenement', $3, 'Entrée libre.', 'Salle polyvalente', now() + interval '10 days', 'publiee', now())`, [T, commune, `Événement ${i}`]);
      }
    }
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

async function ouvrir(chemin, largeur) {
  const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(base + chemin);
  await page.waitForLoadState('networkidle');
  return { page, contexte };
}
// Un écran se remplit à sa première ouverture (décision 0083) : attendre son titre, puis la fin des « Chargement… ».
const ouvrirEcran = async (page, ancre) => {
  await page.evaluate((a) => { location.hash = a; }, ancre);
  await page.locator(`#${ancre} h2`).first().waitFor();
  await page.waitForFunction((a) => !document.getElementById(a).textContent.includes('Chargement…'), ancre);
  await page.waitForLoadState('networkidle');
};

async function mesurer(page, ou) {
  await page.evaluate(readFileSync(AXE, 'utf8'));
  const { violations } = await page.evaluate(() => window.axe.run(document, { resultTypes: ['violations'] }));
  assert.deepEqual(violations.map((v) => `${v.id} : ${v.nodes.map((n) => n.target).join(', ')}`), [], ou);
  const mesures = await page.evaluate(() => {
    const visibles = [...document.querySelectorAll('body *')].filter((e) => e.checkVisibility() && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
    return {
      petitTexte: visibles.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => e.textContent.trim().slice(0, 30)),
      petitesCibles: [...document.querySelectorAll('a, button, input, select, textarea, summary, [role="tab"]')].filter((e) => e.checkVisibility())
        .map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.height < 24 || r.width < 24).map(([e]) => e.textContent.trim().slice(0, 30)),
      debordement: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
  assert.deepEqual(mesures.petitTexte, [], `${ou} : texte < 12 px`);
  assert.deepEqual(mesures.petitesCibles, [], `${ou} : cible < 24 px`);
  assert.equal(mesures.debordement, false, `${ou} : défilement horizontal`);
}

test('mêmes écrans à 375 et 1280 px, mesurés', opts, async () => {
  for (const commune of ['bureau-a', 'bureau-b']) {
    for (const largeur of [375, 1280]) {
      const { page, contexte } = await ouvrir(`/${commune}/`, largeur);
      const ou = `${commune}, ${largeur} px`;
      for (const role of ['banner', 'main', 'contentinfo']) assert.equal(await page.getByRole(role).count(), 1, `${ou} : repère ${role}`);
      assert.ok(await page.getByRole('contentinfo').getByRole('link', { name: 'Plan du site' }).isVisible(), `${ou} : pied de page`);
      await mesurer(page, `${ou}, accueil`);
      for (const [ancre, nom] of ECRANS) {
        await ouvrirEcran(page, ancre);
        assert.ok(await page.getByRole('heading', { name: nom, exact: true, level: 2 }).isVisible(), `${ou} : « ${nom} »`);
        await mesurer(page, `${ou}, ${nom}`);
      }
      await contexte.close();
    }
  }
});

test('fiche mairie : coordonnées et horaires ; absentes, « indisponible »', opts, async () => {
  let { page, contexte } = await ouvrir('/bureau-a/', 1280);
  await ouvrirEcran(page, 'mairie');
  const mairie = page.locator('#mairie');
  assert.ok(await mairie.getByRole('link', { name: '01 02 03 04 05' }).isVisible());
  assert.match(await mairie.innerText(), /Lundi au Vendredi : 08 h 30 – 12 h 00, 14 h 00 – 17 h 30/);
  await contexte.close();
  ({ page, contexte } = await ouvrir('/bureau-b/', 1280));
  assert.equal((await page.locator('#mairie').innerText()).match(/indisponible/g).length, 4, 'adresse, téléphone, e-mail, horaires');
  await contexte.close();
});

// Version bureau recopiée de MAT (décision 0074) : trois colonnes de cartes.
// On mesure le bas de la dernière carte de chaque colonne, jamais la hauteur
// d’une colonne (la grille les étire à l’identique : ADR-0049 de MAT). Écart
// plafonné à 25 %, comme MAT (tests/e2e/bureau-equilibre.spec.js), mesuré comme
// lui sur une commune au contenu complet (fiche, actualités, agenda) : une
// commune qui n’a encore rien publié a forcément une colonne plus courte.
const PLAFOND = 0.25;
test(`bureau : la mise en page de MAT, trois colonnes, écart de hauteur ≤ ${PLAFOND * 100} %`, opts, async () => {
  const colonnes = (page) => page.evaluate(() => {
    const grille = document.querySelector('.d-main-grid');
    const haut = grille.getBoundingClientRect().top;
    return [...grille.querySelectorAll(':scope > .d-col')].map((c) => {
      const cartes = [...c.children].filter((x) => x.checkVisibility());
      return Math.round(cartes[cartes.length - 1].getBoundingClientRect().bottom - haut);
    });
  });
  for (const commune of ['bureau-a', 'bureau-b']) {
    const { page, contexte } = await ouvrir(`/${commune}/`, 1280);
    await page.locator('#d-actus .d-actu-item, #d-actus .d-vide').first().waitFor();
    const hauteurs = await colonnes(page);
    assert.equal(hauteurs.length, 3, `${commune} : trois colonnes`);
    const [min, max] = [Math.min(...hauteurs), Math.max(...hauteurs)];
    if (commune === 'bureau-a') assert.ok((max - min) / max <= PLAFOND, `${commune} : écart ${hauteurs.join(' / ')}`);
    // L’entête et les tuiles du téléphone cèdent la place au bandeau et à la barre de MAT.
    assert.equal(await page.locator('header.entete').isVisible(), false);
    assert.equal(await page.locator('nav.rubriques').isVisible(), false);
    assert.ok(await page.getByRole('heading', { level: 1, name: /Bienvenue à/ }).isVisible());
    assert.ok(await page.locator('.d-hero.d-hero-sans-photo').isVisible(), 'sans photo : la couleur de la commune');
    // Barre : les tuiles de la commune, sauf ce qui a déjà sa carte ou son bouton.
    const barre = page.locator('.d-nav-links');
    assert.ok(await barre.getByRole('link', { name: 'Carburants' }).isVisible());
    assert.equal(await barre.getByRole('link', { name: 'Agenda' }).count(), 0);
    await contexte.close();
  }
  // Mobile : rien du bureau, les tuiles du téléphone.
  const { page, contexte } = await ouvrir('/bureau-a/', 375);
  assert.equal(await page.locator('.d-main-grid').isVisible(), false);
  assert.equal(await page.locator('.d-entete').isVisible(), false);
  assert.ok(await page.locator('nav.rubriques').isVisible());
  await contexte.close();
});

test('bureau : cartes remplies par les données de la commune, rien d’inventé', opts, async () => {
  let { page, contexte } = await ouvrir('/bureau-a/', 1280);
  await page.locator('#d-actus .d-actu-item').first().waitFor();
  assert.equal(await page.locator('#d-actus .d-actu-item').count(), 3, 'trois actualités, comme MAT');
  assert.match(await page.locator('.d-horaires').innerText(), /Lundi au Vendredi\s+08 h 30 – 12 h 00, 14 h 00 – 17 h 30/);
  assert.equal(await page.locator('.d-mairie-actions').getByRole('link', { name: '01 02 03 04 05' }).getAttribute('href'), 'tel:0102030405');
  await page.locator('#d-prochain .d-featured').waitFor();
  assert.match(await page.locator('#d-prochain').innerText(), /Événement 1[\s\S]*Dans 10 jours/);
  // Urgences et Accessibilité : les fenêtres du téléphone, le focus revient au bouton.
  await page.locator('#bureau-urgences').click();
  assert.ok(await page.locator('#urgences').isVisible());
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'bureau-urgences');
  // Signalement rapide : la catégorie touchée est déjà choisie dans l’écran.
  const categorie = page.locator('#d-signal a').first();
  if (await categorie.count()) {
    const libelle = (await categorie.innerText()).replace(/\s+/g, ' ').trim();
    await categorie.click();
    await page.locator('#signaler.ouvert').waitFor();
    assert.equal((await page.locator('#signaler [aria-pressed="true"]').innerText()).replace(/\s+/g, ' ').trim(), libelle);
  }
  await contexte.close();
  // Commune sans fiche : « indisponible », jamais des horaires par défaut.
  ({ page, contexte } = await ouvrir('/bureau-b/', 1280));
  assert.match(await page.locator('.d-col-left .d-card').first().innerText(), /indisponible/i);
  assert.equal(await page.locator('.d-mairie-actions').count(), 0);
  await contexte.close();
});
