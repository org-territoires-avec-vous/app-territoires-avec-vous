// E2E (T30, décisions 0062 et 0063) : à l’accueil, les cartes « Bus et trains » et
// « Carburant » côte à côte, comme les bandeaux de MAT ; l’écran « Bus et
// trains » : prochains départs par arrêt, transport à la demande (lien, aucun
// horaire recopié), planning sur 7 jours, sources datées ; hors ligne, derniers
// horaires du téléphone. Console de la mairie : afficher un arrêt proposé.
// Mobile et bureau ; axe, texte ≥ 12 px, cibles ≥ 24 px ; réseau externe coupé
// (les sources sont lues par la tâche, simulée ici avec des archives fabriquées).
import { readFileSync } from 'node:fs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import pg from 'pg';
import { chromium } from 'playwright';
import { urlBase } from '../db/aide.js';
import { enSuperAdmin, uid } from '../db/aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { couperReseauExterne } from './reseau.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';
import { archiveCars, archiveTrains } from '../fixtures/gtfs.js';
import { tacheTransports } from '../../lib/transports.js';
import { tacheTempsReel } from '../../lib/transports-rt.js';
import { alerte, flux, trajetMaj } from '../fixtures/gtfs-rt.js';
import { ajouterJours } from '../../lib/gtfs.js';
import { heureDeParis } from '../../lib/dechetteries.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url && urlProprietaire ? false : 'DATABASE_URL ou DATABASE_MIGRATOR_URL absente' };
const T = uid(7201); const A = uid(7211); const U = uid(7291);
const MAIRIE = { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A };
const AUJ = heureDeParis(new Date()).date;

let pool; let serveur; let navigateur; let base;

async function enProprietaire(fn) {
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}
const reinitialiser = async () => {
  await enSuperAdmin(url, (c) => c.query(`DELETE FROM transport_choix WHERE source LIKE 'essai-%'`));
  await enProprietaire((c) => c.query(`DELETE FROM transport_source WHERE id LIKE 'essai-%'`));
};
async function nettoyer(c) {
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (opts.skip) return;
  await reinitialiser();
  await enProprietaire(async (c) => {
    await c.query(`UPDATE transport_source SET reussite_le = now() WHERE id NOT LIKE 'essai-%'`);
    await c.query(`INSERT INTO transport_source (id, libelle, url, site, lien_tad, departements) VALUES
                     ('essai-cars', 'Cars fictifs', 'https://essai.invalid/cars.zip', 'https://essai.invalid/', 'https://essai.invalid/tad', '{99}'),
                     ('essai-trains', 'Trains fictifs', 'https://essai.invalid/trains.zip', NULL, NULL, '{99}')`);
    await c.query(`INSERT INTO transport_flux (id, source, libelle, url) VALUES ('essai-trains-rt', 'essai-trains', 'Trains fictifs — temps réel', 'https://essai.invalid/rt')`);
  });
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000721', 'CC des Transports', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, codes_postaux, departement)
                   VALUES ($1, $2, '99721', 'Voyageuse A', 'voyageuse-a', true, 'active', 47.8, 1.7, '{99100}', '99') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'transports-7291@essai.invalid', 'Mairie transports') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/voyageuse-a/', $1, $2, 'provisoire')`, [T, A]);
  });
  pool = creerPool(url);
  const archives = { 'https://essai.invalid/cars.zip': archiveCars(AUJ), 'https://essai.invalid/trains.zip': archiveTrains(AUJ) };
  const r = await tacheTransports(pool, { fetch: async (u) => ({ ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => archives[u] }) });
  assert.ok(r.sources.every((s) => s.etat === 'ok'));
  // Info trafic (décision 0063) : un retard aujourd’hui, une suppression demain, une alerte sur la ligne.
  const rt = flux([
    ['r1', trajetMaj({ trajet: 'TR1', jour: AUJ, arrets: [{ quai: 'StopPoint:G1', retard: 300 }] })],
    ['r2', trajetMaj({ trajet: 'TR1', jour: ajouterJours(AUJ, 1), supprime: true })],
    ['a1', alerte({ entete: 'Travaux sur la ligne K16', description: 'Cars de substitution entre Gare deux et Gare fictive.', route: 'K', url: 'https://essai.invalid/travaux' })],
  ]);
  const t = await tacheTempsReel(pool, { fetch: async () => ({ ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => rt }) });
  assert.equal(t.flux.find((f) => f.flux === 'essai-trains-rt').etat, 'ok');
  serveur = construireApp({ pool, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null, trouverCommune: async () => null,
    authentifier: async (req) => (req.originalUrl.startsWith('/voyageuse-a/admin') || req.originalUrl.startsWith('/voyageuse-a/api/admin') ? MAIRIE : null) }).listen(0);
  base = `http://localhost:${serveur.address().port}`;
  navigateur = await chromium.launch();
});

after(async () => {
  if (opts.skip) return;
  await navigateur?.close();
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
  await reinitialiser();
  await enProprietaire((c) => c.query(`UPDATE transport_source SET reussite_le = NULL WHERE id NOT LIKE 'essai-%'`));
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

for (const [largeur, nom] of [[390, 'mobile'], [1280, 'bureau']]) {
  test(`${nom} : cartes bus et carburant côte à côte, écran « Bus et trains », hors ligne`, opts, async () => {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 }, geolocation: { latitude: 47.846, longitude: 1.7 } });
    await couperReseauExterne(contexte);
    const page = await contexte.newPage();
    await page.goto(`${base}/voyageuse-a/`);
    const bus = page.locator('a.carte-bus'); const carbu = page.locator('a.carte-carburant');
    if (largeur < 1024) {
      await page.locator('#carte-bus').filter({ hasText: /→ Ville A|→ Grande Ville/ }).waitFor();
      await page.locator('#carte-carburant').filter({ hasNotText: 'Chargement…' }).waitFor();
      const [b, c] = [await bus.boundingBox(), await carbu.boundingBox()];
      assert.equal(Math.round(b.y), Math.round(c.y), 'sur la même ligne');
      assert.ok(b.x < c.x, 'le bus à gauche, le carburant à droite (MAT)');
      assert.match(await page.locator('#carte-bus-detail').innerText(), /^(Car 8 · Mairie|Car 8 · Le Hameau|Train K16 · Gare de .+ · (retard 5 min · )?⚠️ info trafic)$/, 'l’alerte des trains ne marque que la carte d’un train');
      assert.equal(await page.locator('#carte-carburant').innerText(), 'Aucun prix de Gazole', 'aucun prix inventé');
    } else {
      // Bureau (décision 0074) : la carte « Bus et trains » de MAT, colonne de gauche.
      await page.locator('#d-transports').filter({ hasText: /→ Ville A|→ Grande Ville/ }).waitFor();
    }
    await mesurer(page);

    await (largeur < 1024 ? bus : page.getByRole('link', { name: 'Tout voir : horaires des bus et des trains' })).click();
    const zone = page.locator('#transports');
    await zone.getByRole('heading', { name: 'Bus et trains', level: 2 }).waitFor();
    const texte = await zone.innerText();
    assert.match(texte, /Prochains départs\s+🚌 Mairie\s+À 0,1 km de la mairie, à vol d’oiseau\s+Car 8 → Ville A/);
    assert.match(texte, /🚆 Gare de Gare fictive\s+À 4,0 km de la mairie, à vol d’oiseau\s+Train K16 → Grande Ville/);
    assert.doesNotMatch(texte, /La Croix|Gare trois/, 'arrêts non retenus automatiquement');
    assert.match(texte, /Transport à la demande\s+Le réseau Cars fictifs propose aussi un transport à la demande/);
    assert.equal(await zone.getByRole('link', { name: 'Réserver · En savoir plus' }).getAttribute('href'), 'https://essai.invalid/tad');
    assert.match(texte, /Planning sur 7 jours\s+Aujourd’hui — /);
    assert.match(texte, /Horaires théoriques publiés par Cars fictifs, lus le .+\. Retards et suppressions ne sont pas affichés\./);
    // Info trafic : l’alerte de la ligne, l’état du flux, le retard et la suppression en toutes lettres.
    assert.match(texte, /Info trafic\s+⚠️ Travaux sur la ligne K16\s+Gare de Gare fictive, Gare de Gare deux\s+Cars de substitution entre Gare deux et Gare fictive\./);
    assert.equal(await zone.getByRole('link', { name: 'En savoir plus sur cette perturbation' }).getAttribute('href'), 'https://essai.invalid/travaux');
    assert.match(texte, /Trains fictifs : info trafic lue à \d\d\sh\s\d\d\./);
    assert.match(texte, /Horaires théoriques publiés par Trains fictifs, lus le .+\. Retards, suppressions et alertes : info trafic de Trains fictifs, lue à \d\d\sh\s\d\d\./);
    assert.match(texte, /Aujourd’hui — [^\n]+\n[\s\S]*?Train K16 → Grande Ville\s+07:10 \(\+5 min\)/);
    assert.match(texte, /Demain — [^\n]+\n[\s\S]*?Train K16 → Grande Ville\s+07:10 \(supprimé\)/);
    assert.equal(await zone.locator('article.transport-jour').count(), 7);
    await mesurer(page);

    // « Voir la carte » : une étiquette par arrêt affiché, le point de la
    // mairie ; les lignes de l’arrêt dans sa bulle ; « Masquer la carte ».
    assert.equal(await zone.locator('#carte-arrets').isVisible(), false);
    await zone.getByRole('button', { name: 'Voir la carte' }).click();
    await zone.locator('#carte-arrets .etiquette-prix').first().waitFor();
    const etiquettes = await zone.locator('#carte-arrets .etiquette-prix').allInnerTexts();
    assert.equal(etiquettes.length, await zone.locator('article.transport-arret').count(), 'un repère par arrêt de la liste');
    assert.ok(etiquettes.includes('🚌 Mairie') && etiquettes.includes('🚆 Gare de Gare fictive'), etiquettes.join(' | '));
    assert.equal(await zone.locator('#carte-arrets path.leaflet-interactive').count(), 1, 'point de la mairie');
    await zone.locator('#carte-arrets .leaflet-marker-icon', { hasText: '🚌 Mairie' }).click();
    await zone.locator('.leaflet-popup-content').waitFor();
    // Fondu d’ouverture de la bulle terminé : à demi transparente, axe y mesure un faux défaut de contraste.
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#carte-arrets .leaflet-popup')).opacity === '1');
    assert.equal(await zone.locator('.leaflet-popup-content').innerText(), 'Mairie\nLignes : Car 8 — à 0,1 km de la mairie, à vol d’oiseau');
    await mesurer(page);
    await zone.getByRole('button', { name: 'Masquer la carte' }).click();
    assert.equal(await zone.locator('#carte-arrets').isVisible(), false);

    // « Autour de moi » : seule la position arrondie part ; la distance est
    // recalculée sur le téléphone avec la position exacte (La Croix : 0,1 km).
    let envoye = null;
    page.on('request', (r) => { if (r.url().endsWith('/api/transports/autour')) envoye = r.postDataJSON(); });
    await contexte.grantPermissions(['geolocation']);
    await zone.getByRole('button', { name: 'Autour de moi' }).click();
    await zone.getByText('À 0,1 km de vous, à vol d’oiseau').first().waitFor();
    assert.deepEqual(envoye, { latitude: 47.85, longitude: 1.7 });
    const autour = await zone.innerText();
    assert.match(autour, /🚌 La Croix, carrefour\s+À 0,1 km de vous, à vol d’oiseau/);
    assert.doesNotMatch(autour, /🚌 Mairie\s/, 'la Mairie est à 5 km de vous');
    assert.equal(await zone.getByRole('button', { name: 'Autour de moi' }).getAttribute('aria-pressed'), 'true');
    await mesurer(page);
    await zone.getByRole('button', { name: 'Autour de la mairie' }).click();
    await zone.getByText('À 0,1 km de la mairie, à vol d’oiseau').first().waitFor();
    // Position refusée : retour à la mairie, en le disant. La position de la
    // visite est gardée en mémoire de la page (décision 0075) : un rechargement
    // l’efface, et le refus suivant se voit.
    await page.reload();
    await page.goto(`${base}/voyageuse-a/#transports`);
    await zone.getByRole('heading', { name: 'Bus et trains', level: 2 }).waitFor();
    await page.evaluate(() => { navigator.geolocation.getCurrentPosition = (_ok, ko) => ko({ code: 1, message: 'refus' }); });
    await zone.getByRole('button', { name: 'Autour de moi' }).click();
    await zone.getByText('Position indisponible : arrêts autour de la mairie.').waitFor();

    // Hors ligne : les derniers horaires gardés sur le téléphone, avec leur date.
    await page.route('**/api/transports', (r) => r.abort());
    await page.reload();
    await page.goto(`${base}/voyageuse-a/#transports`);
    await zone.getByText(/Hors ligne : derniers horaires gardés sur ce téléphone, lus le /).waitFor();
    const horsLigne = await zone.innerText();
    assert.match(horsLigne, /Car 8 → Ville A/);
    // L’info trafic gardée n’est plus d’actualité : retirée, et c’est dit.
    assert.doesNotMatch(horsLigne, /Travaux sur la ligne K16|\+5 min|supprimé/);
    assert.match(horsLigne, /Trains fictifs : info trafic indisponible pour le moment\. Les horaires affichés sont théoriques\./);
    await contexte.close();
  });
}

test('console de la mairie : arrêts automatiques, afficher un arrêt proposé', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/voyageuse-a/admin#onglet-transports`);
  const p = page.locator('#onglet-transports');
  await p.getByRole('heading', { name: 'Bus et trains', level: 2 }).waitFor();
  await p.getByRole('heading', { name: 'Affichés aux habitants (4)' }).waitFor();
  assert.match(await p.innerText(), /La Croix, carrefour\s+Arrêt de car · 5 km de la mairie · masqué \(choix automatique\)/);
  await mesurer(page, 'main');
  await p.getByRole('button', { name: 'Afficher « La Croix, carrefour »' }).click();
  await page.getByText('« La Croix, carrefour » affiché.').waitFor();
  await p.getByRole('heading', { name: 'Affichés aux habitants (5)' }).waitFor();
  assert.match(await p.innerText(), /La Croix, carrefour\s+Arrêt de car · 5 km de la mairie · affiché \(choix de la mairie\)/);
  await p.getByRole('button', { name: 'Revenir au choix automatique pour « La Croix, carrefour »' }).click();
  await page.getByText('« La Croix, carrefour » : retour au choix automatique.').waitFor();
  await mesurer(page, 'main');
  await contexte.close();
});
