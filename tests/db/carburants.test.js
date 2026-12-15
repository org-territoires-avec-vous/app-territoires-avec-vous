// Carburants (T29, décision 0058) : la tâche écrit le flux en base (prix par
// carburant avec sa date) ; l’habitant voit les stations du rayon de la
// mairie, ou autour d’une position qui n’est JAMAIS enregistrée ; le nom d’une
// station est saisi par l’intercommunalité, pour son seul territoire, jamais
// par une mairie ; un flux en panne garde les derniers prix, et alerte une fois.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import pg from 'pg';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { flux } from '../fixtures/carburants-flux.js';
import { tacheCarburants, tacheEnseignes } from '../../lib/carburants.js';
import { overpass } from '../fixtures/overpass-enseignes.js';

const url = urlBase('DATABASE_URL');
const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url && urlProprietaire ? false : 'DATABASE_URL ou DATABASE_MIGRATOR_URL absente' };

const T = uid(8201); const T2 = uid(8202);
const A = uid(8211); const Z = uid(8214);
const U = uid(8291);
const HOTE = 'carburants.essai.invalid';
const ADMINS = {
  T: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
  T2: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T2, commune_id: null },
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
};
// Position envoyée par « Autour de moi » : ses chiffres ne doivent se retrouver nulle part en base.
const SONDE = { latitude: 48.4712, longitude: 2.4688 };

let pool; let serveur; let port;
const maintenant = Date.now();
const quand = (min) => (min === null ? null : new Date(maintenant + min * 60_000).toISOString());
const fetchFlux = async (u) => {
  const dep = /code_departement="([^"]+)"/.exec(decodeURIComponent(u))?.[1];
  return { ok: true, status: 200, json: async () => flux(quand).filter((r) => r.code_departement === dep) };
};
const enPanne = async () => ({ ok: false, status: 503, json: async () => ({}) });

async function enProprietaire(fn) {
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}
const reinitialiser = () => enProprietaire(async (c) => {
  await c.query(`DELETE FROM carburant_station WHERE departement IN ('99', '98')`);
  await c.query(`UPDATE carburant_flux SET reussite_le = NULL, echec_le = NULL, motif = NULL, stations = NULL,
                   enseignes_le = NULL, enseignes_echec_le = NULL, enseignes_motif = NULL, enseignes = NULL`);
  await c.query(`DELETE FROM alerte_envoyee WHERE cle LIKE 'carburants:%'`);
});

before(async () => {
  if (opts.skip) return;
  await reinitialiser();
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000821', 'CC Carburants', true), ($2, '999000822', 'CC Ailleurs carburants', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await c.query('DELETE FROM carburant_nom WHERE territoire_id = ANY($1)', [[T, T2]]);
    await c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T, T2]]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, codes_postaux, departement) VALUES
                     ($1, $3, '99821', 'Carburant A', 'carburant-a', true, 'active', 47.8, 1.7, '{99100}', '99'),
                     ($2, $4, '99824', 'Carburant Z', 'carburant-z', true, 'active', 47.0, 1.0, '{99900}', '99')
                   ON CONFLICT (id) DO NOTHING`, [A, Z, T, T2]);
    await c.query(`INSERT INTO commune_preference (territoire_id, commune_id, rayon_evenements_km) VALUES ($1, $2, 20)
                   ON CONFLICT (commune_id) DO UPDATE SET rayon_evenements_km = 20`, [T, A]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'carburants-8291@essai.invalid', 'Admin carburants') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/carburant-a/', $2, $3, 'provisoire'), ($1, '/carburant-z/', $4, $5, 'provisoire')`, [HOTE, T, A, T2, Z]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', sourcesFiche: sourcesHorsLigne,
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
  }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, async (c) => {
    await c.query('DELETE FROM carburant_nom WHERE territoire_id = ANY($1)', [[T, T2]]);
    await c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T, T2]]);
  });
  await reinitialiser();
});

function http(hote, chemin, { methode = 'GET', corps = null, qui = null } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { host: hote };
    if (corps !== null) headers['content-type'] = 'application/json';
    if (qui) headers['x-essai'] = qui;
    const req = request({ host: '127.0.0.1', port, path: chemin, method: methode, headers }, (res) => {
      const m = [];
      res.on('data', (x) => m.push(x));
      res.on('end', () => {
        const t = Buffer.concat(m).toString('utf8');
        resolve({ status: res.statusCode, corps: t.startsWith('{') ? JSON.parse(t) : t });
      });
    });
    req.on('error', reject);
    req.end(corps === null ? undefined : JSON.stringify(corps));
  });
}
const habitant = (commune) => http(HOTE, `/${commune}/api/carburants`);
const autour = (commune, corps) => http(HOTE, `/${commune}/api/carburants/autour`, { methode: 'POST', corps });
const admin = (qui, chemin, corps = null, methode = corps ? 'PUT' : 'GET') => http('127.0.0.1', chemin, { methode, corps, qui });

test('la tâche écrit le flux : stations lisibles du département, prix par carburant avec SA date', opts, async () => {
  const r = await tacheCarburants(pool, { fetch: fetchFlux, maintenant: new Date(maintenant) });
  assert.equal(r.etat, 'ok');
  assert.ok(r.departements.includes('99'));
  const { rows } = await enProprietaire((c) => c.query(
    `SELECT s.id, s.latitude::float8 AS lat, array_agg(p.carburant || '=' || p.prix ORDER BY p.carburant) FILTER (WHERE p.carburant IS NOT NULL) AS prix
       FROM carburant_station s LEFT JOIN carburant_prix p ON p.station_id = s.id WHERE s.departement IN ('99', '98') GROUP BY s.id ORDER BY s.id`,
  ));
  assert.deepEqual(rows.map((x) => x.id), ['99100001', '99100002', '99100003', '99100004', '99100005', '99100007'], 'ni le département 98 ni l’identifiant illisible');
  assert.deepEqual(rows[2].prix, ['e10=1.729', 'gazole=1.699']);
  assert.equal(rows[3].lat, null);
  assert.equal(rows[5].prix, null, 'un prix sans date n’est pas écrit');
  // Une autre instance, dans l’heure : rien à relire.
  assert.equal((await tacheCarburants(pool, { fetch: fetchFlux })).etat, 'a_jour');
});

test('habitant : stations dans le rayon de la mairie, par distance ; sans position, celles de son code postal', opts, async () => {
  const r = await habitant('carburant-a');
  assert.equal(r.status, 200);
  assert.equal(r.corps.autour, 'mairie');
  assert.equal(r.corps.rayon_km, 20);
  assert.equal(r.corps.mairie_situee, true);
  assert.ok(r.corps.lu_le);
  assert.deepEqual(r.corps.stations.map((s) => s.id), ['99100001', '99100002', '99100003', '99100004']);
  const [s1] = r.corps.stations;
  assert.equal(s1.distance_km, 1.3);
  assert.equal(s1.nom, null, 'aucun nom deviné');
  assert.equal(s1.adresse, '1 route fictive');
  assert.deepEqual(s1.prix.map((p) => [p.carburant, p.prix, new Date(p.maj).toISOString()]), [['e10', 1.749, quand(-60)], ['gazole', 1.789, quand(-60)]]);
  assert.equal(r.corps.stations[3].distance_km, null);
});

test('« Autour de moi » : classement autour de la position, qui n’est enregistrée nulle part', opts, async () => {
  assert.equal((await autour('carburant-a', { latitude: 'ici' })).status, 400);
  const r = await autour('carburant-a', SONDE);
  assert.equal(r.status, 200);
  assert.equal(r.corps.autour, 'moi');
  assert.deepEqual(r.corps.stations.map((s) => s.id), ['99100005'], 'sans position, une station n’est pas classée autour de vous');
  assert.equal(r.corps.stations[0].distance_km, 4);
  // Aucune table de la base ne contient la position, ni brute ni arrondie.
  const fuites = await enProprietaire(async (c) => {
    const { rows: tables } = await c.query(`SELECT quote_ident(n.nspname) || '.' || quote_ident(t.relname) AS t FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
                                             WHERE t.relkind = 'r' AND n.nspname IN ('public', 'app', 'migration')`);
    const trouvees = [];
    for (const { t } of tables) {
      // Pas après « chiffre: » : un horodatage « …17:47:48.47… » n’est pas une position (« "lat":48.47 » en est une).
      const { rows } = await c.query(`SELECT count(*)::int AS n FROM ${t} x WHERE row_to_json(x)::text ~ '(^|[^0-9]:|[^:0-9])48\\.47'`);
      if (rows[0].n) trouvees.push(t);
    }
    return trouvees;
  });
  assert.deepEqual(fuites, []);
});

test('le rayon est celui de l’agenda : un seul réglage', opts, async () => {
  await enSuperAdmin(url, (c) => c.query('UPDATE commune_preference SET rayon_evenements_km = 1 WHERE commune_id = $1', [A]));
  const r = await habitant('carburant-a');
  assert.deepEqual(r.corps.stations.map((s) => s.id), ['99100004'], 'à 1 km : seule la station sans position de son code postal');
  await enSuperAdmin(url, (c) => c.query('UPDATE commune_preference SET rayon_evenements_km = 20 WHERE commune_id = $1', [A]));
});

test('enseignes OpenStreetMap : par l’identifiant, une fois par jour ; panne ⇒ les enseignes restent', opts, async () => {
  const requetes = [];
  const osm = async (_u, o) => { requetes.push(new URLSearchParams(o.body).get('data')); return { ok: true, status: 200, json: async () => overpass() }; };
  const r = await tacheEnseignes(pool, { fetch: osm });
  assert.equal(r.etat, 'ok');
  assert.ok(requetes.some((q) => q.includes('"ref:INSEE"="99"')));
  const parId = async () => Object.fromEntries((await habitant('carburant-a')).corps.stations.map((s) => [s.id, s.enseigne]));
  assert.deepEqual(await parId(), { 99100001: 'E.Leclerc', 99100002: 'TotalEnergies', 99100003: null, 99100004: null },
    'deux marques pour un identifiant, ou un nom sans marque : aucune enseigne');
  assert.equal((await tacheEnseignes(pool, { fetch: osm })).etat, 'a_jour', 'une fois par jour');
  // La console montre l’enseigne lue à côté de l’adresse de la source.
  assert.equal((await admin('T', '/api/admin/territoire/carburants/stations/99100001')).corps.enseigne, 'E.Leclerc');
  const c = await admin('T', '/api/admin/territoire/carburants');
  assert.ok(c.corps.flux.enseignes_le);
  // Panne : les enseignes restent, la console le dit.
  await enProprietaire((x) => x.query(`UPDATE carburant_flux SET enseignes_le = now() - interval '1 day'`));
  assert.equal((await tacheEnseignes(pool, { fetch: enPanne })).etat, 'echec');
  assert.equal((await parId())['99100001'], 'E.Leclerc');
  assert.match((await admin('T', '/api/admin/territoire/carburants')).corps.flux.enseignes_motif, /HTTP 503/);
  // Objet retiré d’OpenStreetMap : la station perd son enseigne à la lecture suivante.
  const sansLeclerc = async () => ({ ok: true, status: 200, json: async () => ({ ...overpass(), elements: overpass().elements.filter((e) => e.id !== 1001) }) });
  assert.equal((await tacheEnseignes(pool, { fetch: sansLeclerc })).etat, 'ok');
  assert.equal((await parId())['99100001'], null);
  // Seule la tâche écrit une enseigne.
  await assert.rejects(withContext(pool, { role: 'admin_territoire', territoire: T, utilisateur: U },
    (q) => q.query(`UPDATE carburant_station SET enseigne = 'Détournée'`)), /permission denied/);
});

test('l’intercommunalité nomme une station pour SON territoire, par identifiant ; journalisé', opts, async () => {
  assert.equal((await admin('T', '/api/admin/territoire/carburants/stations/99100001')).corps.adresse, '1 route fictive');
  assert.deepEqual((await admin('T', '/api/admin/territoire/carburants/stations/12345678')).corps, { id: '12345678', connue: false }, 'identifiant absent du flux');
  assert.equal((await admin('T', '/api/admin/territoire/carburants/stations/abc')).status, 404);
  assert.equal((await admin('T', '/api/admin/territoire/carburants/stations/abc', { nom: 'X' })).status, 400);
  assert.equal((await admin('T', '/api/admin/territoire/carburants/stations/99100001', { nom: '' })).status, 400);
  const r = await admin('T', '/api/admin/territoire/carburants/stations/99100001', { nom: '  Station fictive   du rond-point ' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.corps.noms.map((x) => [x.station_id, x.nom, x.adresse, x.connue]), [['99100001', 'Station fictive du rond-point', '1 route fictive', true]]);
  // Un identifiant inconnu du flux se nomme, mais la console le signale.
  const inconnu = await admin('T', '/api/admin/territoire/carburants/stations/12345678', { nom: 'Mal recopié' });
  assert.equal(inconnu.corps.noms.find((x) => x.station_id === '12345678').connue, false);
  assert.equal((await admin('T', '/api/admin/territoire/carburants/stations/12345678', null, 'DELETE')).status, 200);

  assert.equal((await habitant('carburant-a')).corps.stations[0].nom, 'Station fictive du rond-point');
  // Autre territoire : ni dans sa console, ni chez ses habitants.
  assert.deepEqual((await admin('T2', '/api/admin/territoire/carburants')).corps.noms, []);
  const z = await autour('carburant-z', { latitude: 47.81, longitude: 1.71 });
  assert.equal(z.corps.stations.find((s) => s.id === '99100001').nom, null);
  const { rows } = await enSuperAdmin(url, (c) => c.query(`SELECT action, detail FROM journal_admin WHERE territoire_id = $1 AND action LIKE 'carburant.%' ORDER BY id`, [T]));
  assert.deepEqual(rows.map((x) => x.action).slice(-3), ['carburant.nommer', 'carburant.nommer', 'carburant.retirer_nom']);
});

test('une mairie ne nomme ni ne lit les noms des stations (RLS)', opts, async () => {
  const ctx = { role: 'admin_commune', territoire: T, commune: A, utilisateur: U };
  await assert.rejects(withContext(pool, ctx, (q) => q.query(`INSERT INTO carburant_nom (territoire_id, station_id, nom) VALUES ($1, '99100002', 'Par la mairie')`, [T])),
    /row-level security/);
  assert.equal((await withContext(pool, ctx, (q) => q.query('SELECT * FROM carburant_nom'))).rowCount, 0);
  assert.equal((await withContext(pool, ctx, (q) => q.query('UPDATE carburant_nom SET nom = $1', ['Détourné']))).rowCount, 0);
  // Ni la source, ni l’écriture directe des prix : seule la tâche écrit.
  assert.equal((await withContext(pool, ctx, (q) => q.query('SELECT * FROM carburant_station'))).rowCount, 0);
  await assert.rejects(withContext(pool, { role: 'admin_territoire', territoire: T, utilisateur: U },
    (q) => q.query(`UPDATE carburant_prix SET prix = 0.5`)), /permission denied/);
});

test('flux en panne : les derniers prix restent, datés ; au-delà de 3 h sans lecture, une alerte par jour', opts, async () => {
  await enProprietaire((c) => c.query(`UPDATE carburant_flux SET reussite_le = now() - interval '4 hours'`));
  const envois = [];
  const envoyerMail = async (m) => { envois.push(m); };
  const config = { email: 'supervision@essai.invalid' };
  const r = await tacheCarburants(pool, { fetch: enPanne, envoyerMail, config });
  assert.equal(r.etat, 'echec');
  assert.match(r.motif, /HTTP 503/);
  assert.equal(r.alerte, true);
  assert.equal(envois.length, 1);
  assert.match(envois[0].texte, /derniers prix, avec leur date/);
  assert.equal((await tacheCarburants(pool, { fetch: enPanne, envoyerMail, config })).alerte, false, 'une seule fois par jour');
  const h = await habitant('carburant-a');
  assert.equal(h.corps.stations[0].prix.find((p) => p.carburant === 'gazole').prix, 1.789, 'prix gardés');
  const c = await admin('T', '/api/admin/territoire/carburants');
  assert.match(c.corps.flux.motif, /HTTP 503/);
});
