// E2E (T29, décision 0058) : l’intercommunalité nomme une station par son
// identifiant (l’adresse de la source s’affiche) ; l’habitant ouvre
// « Carburants » depuis le plan du site : stations autour de la mairie, prix et
// âge du relevé en toutes lettres, distance « à vol d’oiseau », carburant
// écarté nommé, station sans position rangée à part ; tri, carburant mémorisé ;
// « Autour de moi » accordé puis refusé ; hors ligne, derniers prix du
// téléphone. Mobile et bureau ; clavier, axe, texte ≥ 12 px, cibles ≥ 24 px ;
// réseau externe coupé (le flux est lu par la tâche, simulée ici).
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
import { flux } from '../fixtures/carburants-flux.js';
import { tacheCarburants, tacheEnseignes } from '../../lib/carburants.js';
import { overpass } from '../fixtures/overpass-enseignes.js';
import { ageJours, libelleAge } from '../../public/carburants.js';

const AXE = createRequire(import.meta.url).resolve('axe-core');
const url = urlBase('DATABASE_URL');
const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url && urlProprietaire ? false : 'DATABASE_URL ou DATABASE_MIGRATOR_URL absente' };
const T = uid(7101); const A = uid(7111); const U = uid(7191);
const TERRITOIRE = { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null };

let pool; let serveur; let navigateur; let base;
const maintenant = Date.now();
const quand = (min) => (min === null ? null : new Date(maintenant + min * 60_000).toISOString());
const age = (min) => libelleAge(ageJours(quand(min)));

const reinitialiser = async () => {
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try {
    await c.query(`DELETE FROM carburant_station WHERE departement IN ('99', '98')`);
    await c.query(`UPDATE carburant_flux SET reussite_le = NULL, echec_le = NULL, motif = NULL, stations = NULL,
                     enseignes_le = NULL, enseignes_echec_le = NULL, enseignes_motif = NULL, enseignes = NULL`);
  } finally { await c.end(); }
};
async function nettoyer(c) {
  await c.query('DELETE FROM carburant_nom WHERE territoire_id = $1', [T]);
  await c.query(`DELETE FROM domaine WHERE hote = 'localhost' AND territoire_id = $1`, [T]);
}

before(async () => {
  if (opts.skip) return;
  await reinitialiser();
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000711', 'CC des Carburants', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, codes_postaux, departement)
                   VALUES ($1, $2, '99711', 'Pompière A', 'pompiere-a', true, 'active', 47.8, 1.7, '{99100}', '99') ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'carburants-7191@essai.invalid', 'Admin carburants') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/pompiere-a/', $1, $2, 'provisoire')`, [T, A]);
  });
  pool = creerPool(url);
  const r = await tacheCarburants(pool, {
    fetch: async (u) => ({ ok: true, status: 200, json: async () => flux(quand).filter((x) => decodeURIComponent(u).includes(`"${x.code_departement}"`)) }),
  });
  assert.equal(r.etat, 'ok');
  // Enseignes OpenStreetMap (fixture) : 99100001 E.Leclerc, 99100005 Intermarché ;
  // 99100002 (TotalEnergies) est nommée par l’intercommunalité, son nom passe avant.
  assert.equal((await tacheEnseignes(pool, { fetch: async () => ({ ok: true, status: 200, json: async () => overpass() }) })).etat, 'ok');
  // Commune du point (bandeau « Vous êtes à … », décision 0075) : aucune ici,
  // jamais geo.api.gouv.fr depuis les tests.
  serveur = construireApp({ pool, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerPush: null, trouverCommune: async () => null,
    authentifier: async (req) => (req.originalUrl.startsWith('/pompiere-a/admin') || req.originalUrl.startsWith('/pompiere-a/api/admin') ? TERRITOIRE : null) }).listen(0);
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

test('console de l’intercommunalité : nommer une station par son identifiant, l’adresse de la source à côté', opts, async () => {
  const contexte = await navigateur.newContext({ viewport: { width: 1280, height: 900 } });
  await couperReseauExterne(contexte);
  const page = await contexte.newPage();
  await page.goto(`${base}/pompiere-a/admin#onglet-carburants`);
  const p = page.locator('#onglet-carburants');
  await p.getByRole('heading', { name: 'Carburants', level: 2 }).waitFor();
  await p.getByText(/Dernière lecture du flux : .* \(6 stations\)\./).waitFor();
  await p.getByText('Aucune station nommée.').waitFor();
  await p.getByLabel('Identifiant de la station').fill('99100002');
  await p.getByLabel('Identifiant de la station').press('Tab');
  await p.getByText('Source : 2 avenue fictive, 99100 VILLE FICTIVE A').waitFor();
  await p.getByLabel('Nom affiché aux habitants').fill('Relais fictif de l’avenue');
  await mesurer(page, 'main');
  await p.getByRole('button', { name: 'Nommer la station' }).click();
  await page.getByText('Station nommée pour tout le territoire.').waitFor();
  const li = p.locator('li', { hasText: 'Relais fictif de l’avenue' });
  await li.getByText('Source : 2 avenue fictive, 99100 VILLE FICTIVE A').waitFor();
  await li.getByText(/^Identifiant 99100002 · /).waitFor();
  await mesurer(page, 'main');
  await contexte.close();
});

for (const [largeur, nom] of [[390, 'mobile'], [1280, 'bureau']]) {
  test(`${nom} : stations autour de la mairie, tri, carburant mémorisé, autour de moi, hors ligne`, opts, async () => {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: 900 }, geolocation: { latitude: 48.4712, longitude: 2.4688 } });
    await couperReseauExterne(contexte);
    const page = await contexte.newPage();
    await page.goto(`${base}/pompiere-a/plan-du-site`);
    await page.getByRole('link', { name: 'Carburants' }).click();
    const zone = page.locator('#carburants');
    await zone.getByRole('heading', { name: 'Carburants', level: 2 }).waitFor();
    await zone.getByText(/^3 stations à 15 km de la mairie au plus, à vol d’oiseau, avec un prix de Gazole\./).waitFor();
    const texte = await zone.innerText();
    // Comme MAT : le relevé du jour (1,789 €) passe devant celui d’hier, pourtant
    // moins cher (1,759 €), qui est grisé ; l’ordre est dit.
    assert.match(texte, new RegExp(`Relais fictif de l’avenue\\s+Gazole : 1,759 €\\s+${age(-26 * 60)} — \\d{2}/\\d{2} à \\d+ h \\d{2}\\s+📍 2 avenue fictive, VILLE FICTIVE A\\s+📏 À 4,\\d km de la mairie, à vol d’oiseau`));
    assert.match(texte, new RegExp(`E\\.Leclerc — VILLE FICTIVE A\\s+Gazole : 1,789 €\\s+${age(-60)}[^\\n]*\\s+📍 1 route fictive, VILLE FICTIVE A`));
    assert.doesNotMatch(texte, /TotalEnergies/, 'le nom saisi passe avant l’enseigne');
    assert.match(texte, /Enseignes : © les contributeurs d’OpenStreetMap/);
    assert.ok(texte.indexOf('1 route fictive') < texte.indexOf('Relais fictif'), 'un relevé d’hier ne passe pas devant un relevé du jour');
    assert.match(texte, /Classées par relevé le plus récent, puis par prix croissant ; un relevé ancien est grisé\./);
    assert.deepEqual(await zone.locator('article.station').evaluateAll((l) => l.map((a) => [a.querySelector('h3').textContent, a.className])), [
      ['E.Leclerc — VILLE FICTIVE A', 'publication station'],
      ['Relais fictif de l’avenue', 'publication station tiede'],
      ['Station — 4 chemin fictif, VILLE FICTIVE A', 'publication station'],
    ]);
    assert.notEqual(await zone.locator('article.station.tiede').evaluate((a) => getComputedStyle(a).backgroundColor),
      await zone.locator('article.station:not(.tiede)').first().evaluate((a) => getComputedStyle(a).backgroundColor), 'le grisé est visible');
    assert.match(texte, /Sans position connue : non classées par distance\s+Station — 4 chemin fictif, VILLE FICTIVE A\s+Gazole : 1,801 €[\s\S]*Distance inconnue/);
    assert.match(texte, /Prix non réévalués\s+Station — 3 rue fictive, VILLE FICTIVE C : Gazole non réévalué depuis le \d{2}\/\d{2} — non affiché/);
    assert.doesNotMatch(texte, /5 quai fictif/, 'hors du rayon');
    await mesurer(page);

    // « Voir la carte » : une étiquette de prix par station située (la station
    // sans position n’y est pas), le point de la mairie ; « Masquer la carte ».
    const voir = zone.getByRole('button', { name: 'Voir la carte' });
    assert.equal(await voir.getAttribute('aria-expanded'), 'false');
    assert.equal(await zone.locator('#carte-stations').isVisible(), false);
    await voir.click();
    await zone.locator('#carte-stations .etiquette-prix').first().waitFor();
    assert.deepEqual((await zone.locator('#carte-stations .etiquette-prix').allInnerTexts()).sort(), ['1,759 €', '1,789 €']);
    assert.equal(await zone.locator('#carte-stations path.leaflet-interactive').count(), 1, 'point de la mairie');
    assert.equal(await zone.getByRole('button', { name: 'Masquer la carte' }).getAttribute('aria-expanded'), 'true');
    await mesurer(page);
    await zone.getByRole('button', { name: 'Masquer la carte' }).click();
    assert.equal(await zone.locator('#carte-stations').isVisible(), false);

    // Tri par distance, au clavier ; puis SP95-E10, gardé sur le téléphone.
    await zone.getByRole('button', { name: 'Plus proche' }).focus();
    await page.keyboard.press('Enter');
    assert.equal(await zone.getByRole('button', { name: 'Plus proche' }).getAttribute('aria-pressed'), 'true');
    assert.match(await zone.locator('article').first().innerText(), /1 route fictive/);
    await zone.getByRole('button', { name: 'SP95-E10' }).click();
    await zone.getByText(/^2 stations .* avec un prix de SP95-E10\. Classées par relevé le plus récent, puis par distance ; un relevé ancien est grisé\. 2 autres sans prix de SP95-E10 déclaré\./).waitFor();
    await page.reload();
    await page.goto(`${base}/pompiere-a/#carburants`);
    await zone.getByText(/avec un prix de SP95-E10\./).waitFor();
    assert.equal(await zone.getByRole('button', { name: 'SP95-E10' }).getAttribute('aria-pressed'), 'true');

    // Autour de moi (position accordée) : distance depuis vous.
    await contexte.grantPermissions(['geolocation']);
    await zone.getByRole('button', { name: 'Gazole' }).click();
    await zone.getByRole('button', { name: 'Autour de moi' }).click();
    await zone.getByText(/^1 station à 15 km de vous au plus/).waitFor();
    assert.match(await zone.innerText(), /Intermarché — VILLE FICTIVE LOIN\s+Gazole : 1,600 €[\s\S]*À 4,0 km de vous, à vol d’oiseau/);
    await mesurer(page);
    // Position refusée (PERMISSION_DENIED) : retour à la mairie, annoncé. Le
    // refus est simulé : sans permission, Chromium sans écran laisse la
    // demande en attente au lieu de la refuser.
    // La position de la visite est gardée en mémoire de la page (décision
    // 0075) : un nouveau « Autour de moi » la réutilise sans redemander ; un
    // rechargement l’efface, et le refus suivant se voit.
    await zone.getByRole('button', { name: 'Autour de la mairie' }).click();
    await zone.getByText(/^3 stations à 15 km de la mairie/).waitFor();
    await page.evaluate(() => {
      navigator.geolocation.getCurrentPosition = (_ok, ko) => ko({ code: 1, message: 'User denied Geolocation' });
    });
    await zone.getByRole('button', { name: 'Autour de moi' }).click();
    await zone.getByText(/^1 station à 15 km de vous au plus/).waitFor();
    await page.reload();
    await page.goto(`${base}/pompiere-a/#carburants`);
    await zone.getByText(/^3 stations à 15 km de la mairie/).waitFor();
    await page.evaluate(() => {
      navigator.geolocation.getCurrentPosition = (_ok, ko) => ko({ code: 1, message: 'User denied Geolocation' });
    });
    await zone.getByRole('button', { name: 'Autour de moi' }).click();
    await zone.getByText(/^Position indisponible : stations autour de la mairie\./).waitFor();

    // Hors ligne : les derniers prix gardés sur le téléphone, avec leur date.
    await page.route('**/api/carburants', (r) => r.abort());
    await page.reload();
    await page.goto(`${base}/pompiere-a/#carburants`);
    await zone.getByText(/Hors ligne : derniers prix gardés sur ce téléphone, lus le /).waitFor();
    assert.match(await zone.innerText(), /Relais fictif de l’avenue\s+Gazole : 1,759 €/);
    await mesurer(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.body.dataset.ecran);
    await contexte.close();
  });
}
