// E2E (T23) : version bureau. La même page, mise en page dédiée au-delà de
// 1024 px ; mêmes écrans à 375 et 1280 px (liste contrôlée), axe sans violation,
// texte ≥ 12 px, cibles ≥ 24 px, repères ; écart de hauteur entre les deux
// trois colonnes de rubriques plafonné à 25 % (leçon ADR-0049 de MAT) ; plafond
// provisoire de 40 % décidé par le porteur (décision 0029). Chaque écran
// s’ouvre par son adresse (#ancre, décision 0033). Deux communes fictives,
// réseau externe coupé.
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
  for (const nom of ['Agenda', 'Signalement citoyen']) await page.getByRole('heading', { name: nom, level: 2, includeHidden: true }).waitFor({ state: 'attached' });
  return { page, contexte };
}
const ouvrirEcran = async (page, ancre) => { await page.evaluate((a) => { location.hash = a; }, ancre); await page.locator(`#${ancre}`).waitFor(); };

async function mesurer(page, ou) {
  await page.addScriptTag({ path: AXE });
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
        assert.ok(await page.getByRole('heading', { name: nom, level: 2 }).isVisible(), `${ou} : « ${nom} »`);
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

// ⚠️ PROVISOIRE (porteur, 12 décembre 2026) : la 13ᵉ tuile par défaut (Services
// du territoire, T26) fait 7 rangées de tuiles, qu’aucune répartition en trois
// colonnes ne ramène sous 25 % (mesuré : 306 / 210 / 205 px). Le porteur accepte
// le déséquilibre jusqu’à ce que toutes les tuiles soient développées ; on
// rééquilibrera alors et on remettra PLAFOND à 0.25. Le plafond de 40 % reste là
// pour attraper une rubrique qui exploserait (dix tuiles, une colonne vide).
const PLAFOND = 0.4;
test(`bureau : trois colonnes de rubriques, écart de hauteur ≤ ${PLAFOND * 100} %`, opts, async () => {
  // On mesure le bas de la dernière tuile de chaque colonne, jamais la hauteur
  // d’une colonne (la grille les étire à l’identique : ADR-0049 de MAT).
  const colonnes = (page) => page.evaluate(() => {
    const nav = document.querySelector('nav.rubriques');
    const haut = nav.getBoundingClientRect().top;
    const c = new Map();
    for (const r of nav.querySelectorAll('.rubrique')) {
      const x = Math.round(r.getBoundingClientRect().left);
      const tuiles = r.querySelectorAll('.tuile');
      c.set(x, Math.max(c.get(x) ?? 0, tuiles[tuiles.length - 1].getBoundingClientRect().bottom - haut));
    }
    return [...c.values()];
  });
  for (const commune of ['bureau-a', 'bureau-b']) {
    const { page, contexte } = await ouvrir(`/${commune}/`, 1280);
    const hauteurs = await colonnes(page);
    assert.equal(hauteurs.length, 3, `${commune} : trois colonnes`);
    const [min, max] = [Math.min(...hauteurs), Math.max(...hauteurs)];
    assert.ok((max - min) / max <= PLAFOND, `${commune} : écart ${hauteurs.join(' / ')}`);
    await contexte.close();
  }
  // Mobile : une seule colonne.
  const { page, contexte } = await ouvrir('/bureau-a/', 375);
  assert.equal((await colonnes(page)).length, 1);
  await contexte.close();
});
