// Stations de la carte « Eau » (décision 0069) : la mairie choisit le cours
// d’eau et la nappe de SA commune (ou masque la ligne) ; l’habitant reçoit les
// mesures de ce choix ; une commune ne lit ni ne modifie le choix d’une autre.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { appeler } from './http.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesFictives } from '../fixtures/environnement.js';
import { Masquee } from '../../lib/eau-stations.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(9401); const A = uid(9411); const B = uid(9412); const U = uid(9441);
const HOTE = 'stations-eau.essai.invalid';
const ADMINS = {
  communeA: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  communeB: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
};
// Comme Hub’Eau : « aucune » ⇒ ligne masquée.
const base = sourcesFictives();
const sources = {
  ...base,
  cours_eau: async (c) => { if (c.station_hydro === 'aucune') throw new Masquee(); return base.cours_eau(c); },
};

let pool; let serveur; let port;
async function nettoyer(c) {
  await c.query('DELETE FROM commune_preference WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000941', 'Stations eau', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, departement) VALUES
                     ($1, $3, '99941', 'Eau A', 'eau-a', true, 'active', 47.8, 1.8, '99'),
                     ($2, $3, '99942', 'Eau B', 'eau-b', true, 'active', 47.9, 1.7, '99') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'eau-9441@essai.invalid', 'Admin eau') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/eau-a/', $2, $3, 'provisoire'), ($1, '/eau-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sources, envoyerMail: async () => {},
  }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => fetch(`http://127.0.0.1:${port}${chemin}`, {
  method: methode, headers: { 'x-essai': qui, 'content-type': 'application/json' }, ...(corps && { body: JSON.stringify(corps) }),
}).then(async (r) => ({ status: r.status, corps: await r.json() }));
const habitant = async (slug) => JSON.parse((await appeler(port, { hote: HOTE, chemin: `/${slug}/api/environnement` })).corps);
const dernierAppel = (nom, insee) => sources.appels.filter(([n, i]) => n === nom && i === insee).at(-1);

test('par défaut : choix automatique (aucune station transmise), cours d’eau et nappe servis', opts, async () => {
  const e = await habitant('eau-a');
  assert.equal(e.cours_eau.etat, 'ok');
  assert.equal(e.cours_eau.donnees.station.cours_eau, 'Rivière fictive');
  assert.equal(e.nappe.donnees.libelle, 'Haut');
  assert.deepEqual(dernierAppel('cours_eau', '99941'), ['cours_eau', '99941', null]);
  const p = await admin('communeA', '/api/admin/preferences');
  assert.equal(p.corps.station_hydro, null);
  assert.equal(p.corps.station_nappe, null);
});

test('la mairie choisit sa station : l’habitant de SA commune reçoit ce choix, pas l’autre commune', opts, async () => {
  const r = await admin('communeA', '/api/admin/preferences', { station_hydro: 'Z999000102', station_nappe: '09999X0002/PZ2' }, 'PUT');
  assert.equal(r.status, 200);
  assert.equal(r.corps.station_hydro, 'Z999000102');
  await habitant('eau-a');
  assert.deepEqual(dernierAppel('cours_eau', '99941'), ['cours_eau', '99941', 'Z999000102']);
  assert.deepEqual(dernierAppel('nappe', '99941'), ['nappe', '99941', '09999X0002/PZ2']);
  await habitant('eau-b');
  assert.deepEqual(dernierAppel('cours_eau', '99942'), ['cours_eau', '99942', null]);
  assert.equal((await admin('communeB', '/api/admin/preferences')).corps.station_hydro, null);
});

test('« aucune » masque la ligne ; null revient à l’automatique ; code mal formé refusé (route et base)', opts, async () => {
  await admin('communeA', '/api/admin/preferences', { station_hydro: 'aucune' }, 'PUT');
  assert.deepEqual((await habitant('eau-a')).cours_eau, { etat: 'masquee' });
  assert.equal((await admin('communeA', '/api/admin/preferences', { station_hydro: null }, 'PUT')).corps.station_hydro, null);
  assert.equal((await admin('communeA', '/api/admin/preferences', { station_hydro: 'x;DROP' }, 'PUT')).status, 400);
  assert.equal((await admin('communeA', '/api/admin/preferences', { station_nappe: 12 }, 'PUT')).status, 400);
  await assert.rejects(enSuperAdmin(url, (c) => c.query(`UPDATE commune_preference SET station_hydro = 'pas un code' WHERE commune_id = $1`, [A])), /check constraint/);
});

test('cloisonnement : une mairie ne modifie pas le choix d’une autre, même en contournant la route', opts, async () => {
  await admin('communeB', '/api/admin/preferences', { station_nappe: 'aucune' }, 'PUT');
  const n = await withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U }, (q) => q.query(
    `UPDATE commune_preference SET station_nappe = '09999X0001/PZ1' WHERE commune_id = $1`, [B]).then((x) => x.rowCount));
  assert.equal(n, 0);
  assert.equal((await admin('communeB', '/api/admin/preferences')).corps.station_nappe, 'aucune');
});

test('console : stations proches et choix automatique du moment', opts, async () => {
  const r = await admin('communeA', '/api/admin/stations-eau');
  assert.equal(r.status, 200);
  assert.deepEqual(r.corps.hydro.map((s) => s.code), ['Z999000101', 'Z999000102']);
  assert.equal(r.corps.auto.hydro, 'Z999000101');
});
