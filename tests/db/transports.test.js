// Bus et trains (T30, décision 0062) : la tâche écrit les horaires des
// sources en base (jamais pendant une requête d’habitant) ; les arrêts d’une
// commune sont choisis automatiquement (car à 2 km, les deux gares les
// mieux desservies à 10 km) puis affinés par SA mairie, jamais par une autre ; une
// source en panne garde les derniers horaires, datés, et alerte une fois.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import pg from 'pg';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { archiveCars, archiveTrains } from '../fixtures/gtfs.js';
import { tacheTransports } from '../../lib/transports.js';
import { tacheTempsReel } from '../../lib/transports-rt.js';
import { alerte, flux, trajetMaj } from '../fixtures/gtfs-rt.js';
import { ajouterJours } from '../../lib/gtfs.js';
import { heureDeParis } from '../../lib/dechetteries.js';

const url = urlBase('DATABASE_URL');
const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url && urlProprietaire ? false : 'DATABASE_URL ou DATABASE_MIGRATOR_URL absente' };

const T = uid(8301); const T2 = uid(8302);
const A = uid(8311); const B = uid(8312); const Z = uid(8314);
const U = uid(8391);
const HOTE = 'transports.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
  T: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
};
const AUJ = heureDeParis(new Date()).date;
const ARCHIVES = { 'https://essai.invalid/cars.zip': archiveCars(AUJ), 'https://essai.invalid/trains.zip': archiveTrains(AUJ) };
const sources = async (u) => (ARCHIVES[u]
  ? { ok: true, status: 200, headers: new Headers(), arrayBuffer: async () => ARCHIVES[u] }
  : { ok: false, status: 404, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) });
const enPanne = async () => ({ ok: false, status: 503, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) });

let pool; let serveur; let port;

async function enProprietaire(fn) {
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}
// Les vraies sources (Rémi, SNCF) sont mises de côté : lues « à l’instant ».
const reinitialiser = async () => {
  await enSuperAdmin(url, (c) => c.query(`DELETE FROM transport_choix WHERE source LIKE 'essai-%'`));
  await enProprietaire(async (c) => {
  await c.query(`DELETE FROM transport_source WHERE id LIKE 'essai-%'`);
  await c.query(`DELETE FROM alerte_envoyee WHERE cle LIKE 'transports:essai-%'`);
  });
};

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
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000831', 'CC Transports', true), ($2, '999000832', 'CC Ailleurs transports', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T, T2]]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, codes_postaux, departement) VALUES
                     ($1, $4, '99831', 'Transport A', 'transport-a', true, 'active', 47.8, 1.7, '{99100}', '99'),
                     ($2, $4, '99832', 'Transport B', 'transport-b', true, 'active', 47.8, 1.7, '{99100}', '99'),
                     ($3, $5, '99834', 'Transport Z', 'transport-z', true, 'active', 45.0, 5.0, '{99900}', '99')
                   ON CONFLICT (id) DO NOTHING`, [A, B, Z, T, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'transports-8391@essai.invalid', 'Admin transports') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/transport-a/', $2, $3, 'provisoire'), ($1, '/transport-z/', $4, $5, 'provisoire')`, [HOTE, T, A, T2, Z]);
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
  await enSuperAdmin(url, (c) => c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T, T2]]));
  await reinitialiser();
  await enProprietaire((c) => c.query(`UPDATE transport_source SET reussite_le = NULL WHERE id NOT LIKE 'essai-%'`));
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
const habitant = (commune) => http(HOTE, `/${commune}/api/transports`);
const admin = (qui, chemin, corps = null) => http('127.0.0.1', chemin, { methode: corps ? 'PUT' : 'GET', corps, qui });
const choisir = (qui, source, id, affiche) => admin(qui, '/api/admin/transports/arret', { source, id, affiche });

test('la tâche lit les sources du département et écrit arrêts et départs', opts, async () => {
  const r = await tacheTransports(pool, { fetch: sources });
  assert.equal(r.etat, 'fait');
  const parSource = Object.fromEntries(r.sources.map((s) => [s.source, s]));
  assert.equal(parSource['essai-cars'].etat, 'ok');
  assert.equal(parSource['essai-trains'].etat, 'ok');
  assert.equal(parSource['essai-cars'].arrets, 3);
  const { rows } = await enProprietaire((c) => c.query(`SELECT id, couvre_jusqu IS NOT NULL AS couvre, departs FROM transport_source WHERE id LIKE 'essai-%' ORDER BY id`));
  assert.ok(rows.every((x) => x.couvre && x.departs > 0));
  // Relancée aussitôt : rien à relire (une lecture par jour).
  assert.equal((await tacheTransports(pool, { fetch: sources })).etat, 'a_jour');
});

test('habitant : arrêts choisis automatiquement — car à 2 km, les deux gares les mieux desservies — et 7 jours de départs', opts, async () => {
  const r = await habitant('transport-a');
  assert.equal(r.status, 200);
  assert.equal(r.corps.aujourdhui, AUJ);
  assert.deepEqual(r.corps.arrets.map((a) => [a.nom, a.train, a.distance_km]), [
    ['Mairie', false, 0.1], ['Le Hameau', false, 1.5], ['Gare fictive', true, 4], ['Gare deux', true, 7],
  ], 'ni « La Croix » (5 km), ni « Gare trois » (3ᵉ gare)');
  const mairie = r.corps.arrets[0];
  assert.ok(mairie.departs.some((d) => d.jour === AUJ && d.heure === '06:44' && d.ligne === '8' && d.destination === 'Ville A'));
  assert.ok(mairie.departs.every((d) => d.jour >= AUJ), 'rien du passé');
  assert.ok(new Set(mairie.departs.map((d) => d.jour)).size <= 7);
  assert.deepEqual(r.corps.sources.map((s) => s.id), ['essai-cars', 'essai-trains']);
  assert.equal(r.corps.sources[0].lien_tad, 'https://essai.invalid/tad');
  assert.ok(r.corps.sources[0].reussite_le, 'la date de lecture est donnée');
});

test('la mairie affine : afficher, masquer, revenir à l’automatique ; journalisé', opts, async () => {
  const debut = new Date();
  const d = await admin('A', '/api/admin/transports');
  assert.equal(d.status, 200);
  const croix = d.corps.arrets.find((a) => a.nom === 'La Croix, carrefour');
  assert.deepEqual([croix.auto, croix.choix, croix.affiche], [false, null, false]);
  assert.equal(d.corps.arrets.find((a) => a.nom === 'Gare trois').auto, false);

  assert.equal((await choisir('A', 'essai-cars', 'R:SP:3', 'oui')).status, 400);
  assert.equal((await choisir('A', 'essai-cars', 'R:Q:9', true)).status, 400, 'un arrêt hors de la liste proposée');
  assert.equal((await choisir('A', 'essai-cars', 'R:SP:3', true)).status, 200);
  assert.equal((await choisir('A', 'essai-cars', 'R:SP:2', false)).status, 200);
  let noms = (await habitant('transport-a')).corps.arrets.map((a) => a.nom);
  assert.ok(noms.includes('La Croix, carrefour'));
  assert.ok(!noms.includes('Le Hameau'));
  assert.equal((await choisir('A', 'essai-cars', 'R:SP:2', null)).status, 200);
  noms = (await habitant('transport-a')).corps.arrets.map((a) => a.nom);
  assert.ok(noms.includes('Le Hameau'), 'retour à l’automatique');

  const { rows } = await enSuperAdmin(url, (c) => c.query(`SELECT action FROM journal_admin WHERE commune_id = $1 AND action = 'transports.arret' AND le >= $2`, [A, debut]));
  assert.equal(rows.length, 3);
});

test('cloisonnement : le choix d’une mairie ne touche ni sa voisine ni un autre territoire', opts, async () => {
  const b = await admin('B', '/api/admin/transports');
  assert.equal(b.corps.arrets.find((a) => a.nom === 'La Croix, carrefour').choix, null, 'B ne voit pas le choix de A');
  assert.equal((await admin('T', '/api/admin/transports')).status, 403, 'l’intercommunalité ne règle pas les arrêts d’une commune');
  const ctxB = { role: 'admin_commune', territoire: T, commune: B, utilisateur: U };
  assert.equal((await withContext(pool, ctxB, (q) => q.query('SELECT * FROM transport_choix'))).rowCount, 0);
  assert.equal((await withContext(pool, ctxB, (q) => q.query('UPDATE transport_choix SET affiche = false'))).rowCount, 0);
  await assert.rejects(withContext(pool, ctxB, (q) => q.query(
    `INSERT INTO transport_choix (territoire_id, commune_id, source, arret_id, affiche) VALUES ($1, $2, 'essai-cars', 'R:SP:9', true)`, [T, A])), /row-level security/);
  // Les horaires : seule la tâche écrit.
  await assert.rejects(withContext(pool, ctxB, (q) => q.query(`UPDATE transport_depart SET heure = '00:00'`)), /permission denied/);
  assert.equal((await withContext(pool, ctxB, (q) => q.query('SELECT * FROM transport_depart'))).rowCount, 0);
  // Une commune loin de tout : aucun arrêt, aucune source annoncée.
  const z = await habitant('transport-z');
  assert.deepEqual([z.corps.arrets, z.corps.sources], [[], []]);
});

test('« Autour de moi » : arrêts autour de la position (3 km côté serveur), sans le choix de la mairie, position enregistrée nulle part', opts, async () => {
  const autour = (corps) => http(HOTE, '/transport-a/api/transports/autour', { methode: 'POST', corps });
  assert.equal((await autour({ latitude: 'ici' })).status, 400);
  assert.equal((await choisir('A', 'essai-cars', 'R:SP:3', false)).status, 200, 'la mairie masque La Croix autour d’ELLE');
  const r = await autour({ latitude: 47.85, longitude: 1.7 });
  assert.equal(r.status, 200);
  assert.equal(r.corps.autour, 'moi');
  assert.deepEqual(r.corps.arrets.map((a) => [a.nom, a.train, a.distance_km]), [
    ['La Croix, carrefour', false, 0.6], ['Gare deux', true, 1.4], ['Gare fictive', true, 1.6],
  ], 'ni la Mairie (5,6 km) ni Le Hameau (4 km) ; le choix de la mairie ne vaut pas autour de vous');
  assert.ok(r.corps.arrets.every((a) => Number.isFinite(a.latitude) && Number.isFinite(a.longitude)), 'coordonnées jointes : le navigateur recalcule la distance exacte');
  assert.ok(r.corps.arrets[0].departs.length > 0);
  const m = await habitant('transport-a');
  assert.ok(!m.corps.arrets.some((a) => a.nom === 'La Croix, carrefour'), 'autour de la mairie, le choix de la mairie tient');
  assert.ok(m.corps.arrets.every((a) => Number.isFinite(a.latitude) && Number.isFinite(a.longitude)), 'autour de la mairie aussi : coordonnées pour « Voir la carte »');
  assert.ok(Number.isFinite(m.corps.centre?.latitude), 'le point de la mairie, pour la carte');
  assert.deepEqual(r.corps.centre, { latitude: 47.85, longitude: 1.7 }, 'autour de moi : la position arrondie, renvoyée telle quelle');
  assert.equal((await choisir('A', 'essai-cars', 'R:SP:3', null)).status, 200);
  const fuites = await enProprietaire(async (c) => {
    const { rows: tables } = await c.query(`SELECT quote_ident(n.nspname) || '.' || quote_ident(t.relname) AS t FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
                                             WHERE t.relkind = 'r' AND n.nspname IN ('public', 'app', 'migration')`);
    const trouvees = [];
    for (const { t } of tables) {
      const { rows } = await c.query(`SELECT count(*)::int AS n FROM ${t} x WHERE row_to_json(x)::text ~ '47\\.85[^0-9]'`);
      if (rows[0].n) trouvees.push(t);
    }
    return trouvees;
  });
  assert.deepEqual(fuites, []);
});

// Info trafic (décision 0063).
const DEMAIN = ajouterJours(AUJ, 1);
const fluxTrains = flux([
  ['r1', trajetMaj({ trajet: 'TR1', jour: AUJ, arrets: [{ seq: 1, quai: 'StopPoint:G2', retard: 300 }] })],
  ['r2', trajetMaj({ trajet: 'TR1', jour: DEMAIN, supprime: true })],
  ['a1', alerte({ entete: 'Travaux sur la ligne K16', description: 'Cars de substitution entre Gare deux et Gare fictive.', route: 'K' })],
  ['a2', alerte({ entete: 'Grève sur une autre ligne', route: 'AUTRE' })],
]);
const repondre = (buf, status = 200) => async () => ({ ok: status === 200, status, headers: new Headers(), arrayBuffer: async () => buf });
const vieillirFlux = (intervalle) => enProprietaire((c) => c.query(`UPDATE transport_flux SET reussite_le = now() - $1::interval, echec_le = NULL WHERE id = 'essai-trains-rt'`, [intervalle]));

test('info trafic : retard propagé, suppression et alerte ciblée, rapprochés des départs affichés', opts, async () => {
  const r = await tacheTempsReel(pool, { fetch: repondre(fluxTrains) });
  const x = r.flux.find((f) => f.flux === 'essai-trains-rt');
  assert.equal(x.etat, 'ok');
  assert.equal(x.alertes, 1, 'l’alerte d’une autre ligne n’est pas gardée');
  assert.equal((await tacheTempsReel(pool, { fetch: repondre(fluxTrains) })).flux.find((f) => f.flux === 'essai-trains-rt'), undefined, 'relu au plus toutes les deux minutes');

  const h = (await habitant('transport-a')).corps;
  const gare = h.arrets.find((a) => a.nom === 'Gare fictive');
  const aujourdhui = gare.departs.find((d) => d.jour === AUJ && d.heure === '07:10');
  assert.deepEqual([aujourdhui.retard_min, aujourdhui.etat], [5, null], 'retard de Gare deux propagé à Gare fictive');
  assert.equal(gare.departs.find((d) => d.jour === DEMAIN && d.heure === '07:10').etat, 'supprime');
  assert.ok(!('trajet' in aujourdhui) && !('route' in aujourdhui), 'identifiants internes non exposés');
  assert.ok(h.arrets.find((a) => a.nom === 'Mairie').departs.every((d) => !('retard_min' in d)), 'aucun flux pour les cars : rien d’inventé');
  assert.deepEqual(h.trafic.flux.map((f) => [f.source, f.frais]), [['essai-trains', true]]);
  assert.deepEqual(h.trafic.alertes.map((a) => [a.entete, a.arrets]), [['Travaux sur la ligne K16', ['StopArea:G1', 'StopArea:G2']]]);

  // Flux non relu depuis 20 minutes : plus rien d’affiché, et c’est dit.
  await vieillirFlux('20 minutes');
  const v = (await habitant('transport-a')).corps;
  assert.ok(v.arrets.every((a) => a.departs.every((d) => !('retard_min' in d) && !('etat' in d))), 'aucun retard périmé');
  assert.deepEqual([v.trafic.flux[0].frais, v.trafic.alertes], [false, []]);
});

test('info trafic en panne : notée ; au-delà d’une heure sans lecture, une alerte par jour ; cloisonnée', opts, async () => {
  await vieillirFlux('2 hours');
  const envois = [];
  const config = { email: 'supervision@essai.invalid' };
  const r = await tacheTempsReel(pool, { fetch: repondre(Buffer.from('<html>502</html>')), envoyerMail: async (m) => { envois.push(m); }, config });
  const x = r.flux.find((f) => f.flux === 'essai-trains-rt');
  assert.deepEqual([x.etat, x.alerte], ['echec', true]);
  assert.match(envois[0].texte, /info trafic indisponible/);
  await enProprietaire((c) => c.query(`UPDATE transport_flux SET echec_le = now() - interval '10 minutes' WHERE id = 'essai-trains-rt'`));
  const encore = await tacheTempsReel(pool, { fetch: repondre(flux([], { horodatage: Math.floor(Date.now() / 1000) - 7200 })), envoyerMail: async (m) => { envois.push(m); }, config });
  assert.match(encore.flux.find((f) => f.flux === 'essai-trains-rt').motif, /figé/);
  assert.equal(envois.length, 1, 'une seule alerte par jour');
  await enProprietaire((c) => c.query(`DELETE FROM alerte_envoyee WHERE cle LIKE 'transports-rt:essai-%'`));

  const ctxB = { role: 'admin_commune', territoire: T, commune: B, utilisateur: U };
  for (const t of ['transport_rt', 'transport_alerte']) {
    assert.equal((await withContext(pool, ctxB, (q) => q.query(`SELECT * FROM ${t}`))).rowCount, 0);
    await assert.rejects(withContext(pool, ctxB, (q) => q.query(`DELETE FROM ${t}`)), /permission denied/);
  }
  await assert.rejects(withContext(pool, ctxB, (q) => q.query(`UPDATE transport_flux SET url = 'https://ailleurs.invalid/'`)), /permission denied/);
  const z = await habitant('transport-z');
  assert.deepEqual(z.corps.trafic, { flux: [], alertes: [] }, 'commune sans arrêt : aucun flux annoncé');
});

test('source en panne : les derniers horaires restent ; au-delà de deux jours sans lecture, une alerte par jour', opts, async () => {
  await enProprietaire((c) => c.query(`UPDATE transport_source SET reussite_le = now() - interval '3 days', echec_le = NULL WHERE id LIKE 'essai-%'`));
  const envois = [];
  const envoyerMail = async (m) => { envois.push(m); };
  const config = { email: 'supervision@essai.invalid' };
  const r = await tacheTransports(pool, { fetch: enPanne, envoyerMail, config });
  assert.deepEqual(r.sources.map((s) => [s.source, s.etat, s.alerte]), [['essai-cars', 'echec', true], ['essai-trains', 'echec', true]]);
  assert.match(r.sources[0].motif, /HTTP 503/);
  assert.match(envois[0].texte, /derniers horaires lus, avec leur date/);
  // Un échec il y a moins d’une heure : on ne martèle pas la source.
  assert.equal((await tacheTransports(pool, { fetch: enPanne, envoyerMail, config })).etat, 'a_jour');
  await enProprietaire((c) => c.query(`UPDATE transport_source SET echec_le = now() - interval '2 hours' WHERE id LIKE 'essai-%'`));
  const encore = await tacheTransports(pool, { fetch: enPanne, envoyerMail, config });
  assert.ok(encore.sources.every((s) => s.alerte === false), 'une seule alerte par jour');
  const h = await habitant('transport-a');
  assert.ok(h.corps.arrets[0].departs.length > 0, 'horaires gardés');
  assert.ok(h.corps.sources[0].echec_le, 'la panne est connue de l’écran');
});
