// E2E : aucun « ton sur ton » (demande du porteur, 6 décembre 2026), mesuré
// sur le RENDU de toutes les interfaces : chaque écran de l’habitant, ses
// fenêtres (Urgences, Personnalisation, Installation), les pages du pied de
// page, la connexion, et chaque onglet des trois consoles (commune,
// intercommunalité, plateforme), volets <details> ouverts ; téléphone et
// bureau. Texte ≥ 4,5:1, commandes ≥ 3:1 (fond ou bordure), aucune carte de la teinte
// de son fond sans bordure (« blanc sur blanc ») — tests/e2e/mesure-contraste.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { couperReseauExterne } from './reseau.js';
import { mesurerTonSurTon } from './mesure-contraste.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesFictives } from '../fixtures/environnement.js';
import { flux } from '../fixtures/carburants-flux.js';
import { lireStation } from '../../lib/carburants.js';
import { avantContexte } from '../../db/contexte.js';
import pg from 'pg';

const url = urlBase('DATABASE_URL');
const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
// Stations fictives (T29) : l’écran Carburants est mesuré rempli. Écrites par
// la fonction de la tâche, effacées par le propriétaire (seul à le pouvoir).
const effacerStations = async () => {
  if (!urlProprietaire) return;
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try { await c.query(`DELETE FROM carburant_station WHERE departement IN ('99', '98')`); } finally { await c.end(); }
};
const T = uid(6401); const A = uid(6411); const B = uid(6412); const U = uid(6441);
const ADMINS = {
  commune: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  territoire: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
  plateforme: { utilisateur_id: U, role: 'super_admin', territoire_id: null, commune_id: null },
};
const ECRANS = [{ width: 390, height: 900 }, { width: 1280, height: 900 }];

let pool; let serveur; let navigateur; let base;
async function nettoyer(c) {
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
  for (const t of ['publication', 'dechetterie', 'commune_fiche']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000641', 'Territoire contraste', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
      ($1, $3, '99641', 'Contraste A', 'contraste-a', true, 'active', 47.8, 1.8), ($2, $3, '99642', 'Contraste B', 'contraste-b', true, 'active', 47.9, 1.9)
      ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'contraste-6441@essai.invalid', 'Admin contraste') ON CONFLICT (id) DO NOTHING`, [U]);
    await nettoyer(c);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
      ('localhost', '/contraste-a/', $1, $2, 'provisoire'), ('localhost', '/contraste-b/', $1, $3, 'provisoire')`, [T, A, B]);
    // Écrans REMPLIS : un écran vide ne montre pas ses cartes (la météo blanche sur blanc est passée ainsi).
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, adresse_mairie, telephone, email, horaires) VALUES ($1, $2, '1 place de la Mairie', '01 02 03 04 05', 'mairie@contraste-a.invalid', $3)`,
      [A, T, JSON.stringify([{ du: 'Lundi', au: 'Vendredi', plages: [{ debut: '08:30', fin: '12:00' }], commentaire: null }])]);
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, statut, publie_le) VALUES ($1, $2, 'commune', 'actualite', 'Travaux', 'Circulation alternée.', 'publiee', now())`, [T, A]);
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, lieu, debut, statut, publie_le) VALUES ($1, $2, 'commune', 'evenement', 'Concert', 'Entrée libre.', 'Église', now() + interval '5 days', 'publiee', now())`, [T, A]);
    await c.query(`INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver, dechets_acceptes) VALUES ($1, 'Site', 'Route', 47.81, 1.79, '[]', '[]', '04-01', '10-01', '{Végétaux}')`, [T]);
  });
  pool = creerPool(url);
  const quand = (min) => (min === null ? null : new Date(Date.now() + min * 60_000).toISOString());
  await avantContexte(pool, (q) => q.query('SELECT app.carburants_importer($1, $2)', [['99'], JSON.stringify(flux(quand).map(lireStation).filter(Boolean))]));
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesFictives({}), envoyerMail: async () => {}, envoyerPush: null,
    authentifier: async (req) => (req.hostname === '127.0.0.1' ? ADMINS.plateforme : req.originalUrl.startsWith('/contraste-b/') ? ADMINS.territoire : ADMINS.commune),
  }).listen(0);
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
  await effacerStations();
});

const defauts = [];
const nonMesures = new Set();
async function relever(page, lieu, racine) {
  // Les volets repliés cachent des formulaires : on les ouvre tous.
  await page.evaluate((sel) => { for (const d of document.querySelectorAll(`${sel} details`)) d.open = true; }, racine);
  // Pointeur hors de la page : on mesure le repos, pas le survol.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(150);
  const m = await mesurerTonSurTon(page, racine);
  for (const x of m.texte) defauts.push(`${lieu} — texte ${x}`);
  for (const x of m.commandes) defauts.push(`${lieu} — commande ${x}`);
  for (const x of m.surfaces) defauts.push(`${lieu} — surface ${x}`);
  // Sur une photo, le contraste ne se mesure pas : listé, jamais compté conforme en silence.
  for (const x of m.non_mesures) nonMesures.add(`${lieu.replace(/ \d+ px/, '')} — ${x}`);
}

async function ouvrir(ecran) {
  const contexte = await navigateur.newContext({ viewport: ecran });
  await couperReseauExterne(contexte);
  return { contexte, page: await contexte.newPage() };
}

test('auto-contrôle : le détecteur voit un blanc sur blanc, un champ pâle, un texte pâle, et pas un bouton correct', opts, async () => {
  const { contexte, page } = await ouvrir(ECRANS[0]);
  await page.setContent(`<main style="background:#ffffff;padding:20px">
    <button style="background:#ffffff;color:#1c2b1f;border:0">Blanc sur blanc</button>
    <input aria-label="pâle" style="background:#ffffff;border:1px solid #dddddd">
    <p style="color:#bbbbbb">Texte pâle</p>
    <div style="background:linear-gradient(135deg,#1a3d2b,#38bdf8)"><p style="color:#ffffff">Sur dégradé</p></div>
    <button style="background:#2d6a4f;color:#ffffff;border:0">Correct</button>
    <button style="background:#ffffff;color:#2d6a4f;border:1.5px solid #2d6a4f">Correct aussi</button>
    <div style="background:#f6f3ee;padding:16px"><section style="background:#ffffff;border-radius:18px;padding:16px"><div style="background:#ffffff;border-radius:16px;padding:20px;box-shadow:0 2px 10px #0002">Carte blanche sur blanc</div></section>
    <div style="background:#ffffff;border-radius:16px;padding:20px">Carte blanche sur crème</div></div></main>`);
  const m = await mesurerTonSurTon(page, 'main');
  assert.equal(m.commandes.length, 2, m.commandes.join(' | '));
  assert.ok(m.commandes.some((x) => x.includes('Blanc sur blanc')));
  assert.ok(m.commandes.some((x) => x.startsWith('input')));
  assert.equal(m.texte.length, 2, `texte pâle et dégradé au pire cas : ${m.texte.join(' | ')}`);
  assert.equal(m.surfaces.length, 1, `carte blanche sur blanc seulement : ${m.surfaces.join(' | ')}`);
  assert.ok(m.surfaces[0].includes('Carte blanche sur blanc'));
  await contexte.close();
});

// Un parcours de l’application de l’habitant ; `perso` = réglages de Personnalisation.
async function parcourir(ecran, perso = null) {
    const { contexte, page } = await ouvrir(ecran);
    if (perso) await page.addInitScript((p) => localStorage.setItem('tav_personnalisation', JSON.stringify(p)), perso);
    const lieu = (x) => `habitant ${ecran.width} px${perso ? ` ${JSON.stringify(perso)}` : ''}, ${x}`;
    await page.goto(`${base}/contraste-a/`);
    await page.waitForLoadState('networkidle');
    await relever(page, lieu('accueil'), 'body');
    const ids = await page.evaluate(() => [...document.querySelectorAll('.ecran')].map((e) => e.id).filter(Boolean));
    assert.ok(ids.length >= 10, `écrans trouvés : ${ids.join(', ')}`);
    for (const id of ids) {
      await page.evaluate((x) => { location.hash = x; }, id);
      await page.waitForTimeout(400);
      await relever(page, lieu(`écran #${id}`), `#${id}`);
    }
    await page.evaluate(() => { location.hash = ''; });
    for (const id of ['urgences', 'personnalisation', 'aide-installation']) {
      const ouvert = await page.evaluate((x) => { const d = document.getElementById(x); if (!d?.showModal) return false; d.showModal(); return true; }, id);
      if (!ouvert) continue;
      await page.waitForTimeout(200);
      await relever(page, lieu(`fenêtre #${id}`), `#${id}`);
      await page.evaluate((x) => document.getElementById(x).close(), id);
    }
    const pages = await page.evaluate(() => [...new Set([...document.querySelectorAll('footer a[href]')]
      .map((a) => new URL(a.getAttribute('href'), location.href)).filter((u) => u.origin === location.origin && !u.hash).map((u) => u.pathname))]);
    for (const chemin of [...pages, '/contraste-a/connexion']) {
      await page.goto(`${base}${chemin}`);
      await relever(page, lieu(`page ${chemin}`), 'body');
    }
    await contexte.close();
}

test('habitant : accueil, chaque écran, chaque fenêtre, pages du pied de page', opts, async () => {
  for (const ecran of ECRANS) await parcourir(ecran);
  assert.deepEqual(defauts.splice(0), []);
});

// Les thèmes redéfinissent les fonds : un réglage peut recréer un ton sur ton (leçon MAT,
// contraste-global.spec.js mesure ses cinq rendus).
test('habitant, thèmes : sombre, bleu, contraste élevé (clair et sombre), daltonien', opts, async () => {
  for (const perso of [{ theme: 'sombre' }, { theme: 'bleu' }, { contraste: 'eleve' }, { contraste: 'eleve', theme: 'sombre' }, { daltonien: 'oui' }]) await parcourir(ECRANS[0], perso);
  assert.deepEqual(defauts.splice(0), []);
});

for (const [nom, adresse] of [['commune', () => `${base}/contraste-a/admin`], ['intercommunalité', () => `${base}/contraste-b/admin`],
  ['plateforme', () => `http://127.0.0.1:${serveur.address().port}/admin`]]) {
  test(`console ${nom} : chaque onglet`, opts, async () => {
    for (const ecran of ECRANS) {
      const { contexte, page } = await ouvrir(ecran);
      await page.goto(adresse());
      const onglets = await page.getByRole('tab').all();
      assert.ok(onglets.length >= 3);
      for (const o of onglets) {
        await o.click();
        const panneau = await o.getAttribute('aria-controls');
        await page.waitForFunction((p) => !document.getElementById(p).textContent.includes('Chargement…'), panneau, { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(300);
        await relever(page, `console ${nom} ${ecran.width} px, onglet « ${(await o.innerText()).trim()} »`, 'body');
      }
      await contexte.close();
    }
    assert.deepEqual(defauts.splice(0), []);
  });
}

test('non mesurés (fond photo) : listés', opts, () => {
  console.log([...nonMesures].join('\n') || 'aucun');
});
