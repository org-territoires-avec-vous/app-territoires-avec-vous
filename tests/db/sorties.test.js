// Sorties autour de nous (décision 0072). Sans réseau : l’API OpenAgenda est
// simulée. L’intercommunalité choisit les agendas (proposés ou à la main),
// pour son seul territoire ; une mairie n’en voit rien. Un événement n’est
// gardé que si son lieu est dans le rayon d’une commune servie ; l’habitant
// voit ceux du rayon de SA mairie ; un même événement ne s’affiche qu’une fois
// (même identifiant, ou même jour et même titre ; l’agenda du territoire
// passe devant) ; une panne ne retire rien et se dit ; retiré de la source ⇒
// retiré ; sans clé, rien n’est lu.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { tacheSorties } from '../../lib/sorties.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(3601); const T2 = uid(3602);
const A = uid(3611); const B = uid(3612); const C = uid(3613); const Z = uid(3614);
const U = uid(3691);
const HOTE = 'sorties.essai.invalid';
const VOISIN = '85000001';
const ORLEANS = '35710944'; // agenda proposé (data/sorties-modeles.json), département 45
const ADMINS = {
  T: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
  T2: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T2, commune_id: null },
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
};

// API simulée : un agenda = une liste d’événements ; `null` = en panne.
const sources = new Map();
const demain = (h) => new Date(Date.now() + 24 * 3600_000 + h * 3600_000).toISOString();
const ev = (u, titre, lieu, h = 0) => ({ uid: u, title: { fr: titre }, location: lieu, timings: [{ begin: demain(h), end: demain(h + 2) }] });
const ici = (lat, lon, city = 'Ville') => ({ latitude: lat, longitude: lon, city, name: 'Salle' });
async function fetchAgenda(adresse) {
  const u = new URL(adresse);
  const id = /\/agendas\/(\d+)\/events/.exec(u.pathname)?.[1];
  const s = sources.get(id);
  if (u.hostname !== 'api.openagenda.com' || s === undefined) return { ok: false, status: 404 };
  if (s === null) return { ok: false, status: 503 };
  return { ok: true, status: 200, json: async () => ({ events: s, after: null }) };
}

let pool; let serveur; let port;
const app = (cle) => construireApp({
  pool, hotePlateforme: '127.0.0.1', sourcesFiche: sourcesHorsLigne, fetchAgenda, cleOpenAgenda: cle,
  authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
});

// Le département 45 propose les agendas de MAT ; il est retiré à la fin : une
// commune servie du 45 laissée en base ferait lire ce département aux carburants.
async function nettoyer(c) {
  await c.query('UPDATE commune SET departement = NULL WHERE territoire_id = ANY($1)', [[T, T2]]);
  for (const t of [T, T2]) {
    await c.query('DELETE FROM sortie_agenda WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM publication WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM commune_preference WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [t]);
  }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000361', 'CC des Sorties', true), ($2, '999000362', 'CC Ailleurs sorties', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await nettoyer(c);
    // A et B à ~13 km l’une de l’autre ; C sans position ; Z dans un autre territoire.
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, departement) VALUES
                     ($1, $5, '99361', 'Sortie A', 'sortie-a', true, 'active', 47.80, 1.70, '45'),
                     ($2, $5, '99362', 'Sortie B', 'sortie-b', true, 'active', 47.90, 1.80, '45'),
                     ($3, $5, '99363', 'Sortie C', 'sortie-c', true, 'active', NULL, NULL, '45'),
                     ($4, $6, '99364', 'Sortie Z', 'sortie-z', true, 'active', 47.80, 1.70, '45')
                   ON CONFLICT (id) DO UPDATE SET departement = EXCLUDED.departement`, [A, B, C, Z, T, T2]);
    await c.query(`INSERT INTO commune_preference (territoire_id, commune_id, rayon_evenements_km) VALUES ($1, $2, 10), ($1, $3, 10)`, [T, A, B]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/sortie-a/', $2, $3, 'provisoire'), ($1, '/sortie-b/', $2, $4, 'provisoire'), ($1, '/sortie-c/', $2, $5, 'provisoire')`,
    [HOTE, T, A, B, C]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'sorties-3691@essai.invalid', 'Admin sorties') ON CONFLICT (id) DO NOTHING`, [U]);
    // Déjà dans l’agenda de A, saisi par la mairie : passe devant OpenAgenda.
    await c.query(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, debut, statut, publie_le)
                   VALUES ($1, $2, 'commune', 'evenement', 'Loto de Noël !', 'Saisi par la mairie', $3, 'publiee', now())`, [T, A, demain(3)]);
  });
  pool = creerPool(url);
  serveur = app('cle-essai').listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

function http(hote, chemin, { methode = 'GET', corps = null, qui = null, p = port } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { host: hote };
    if (corps !== null) headers['content-type'] = 'application/json';
    if (qui) headers['x-essai'] = qui;
    const req = request({ host: '127.0.0.1', port: p, path: chemin, method: methode, headers }, (res) => {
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
const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => http('127.0.0.1', `/api/admin/territoire/sorties${chemin}`, { methode, corps, qui });
const habitant = (commune) => http(HOTE, `/${commune}/api/sorties`);

test('l’intercommunalité suit un agenda proposé et un agenda à la main ; refusé sinon', opts, async () => {
  const d = await admin('T', '');
  assert.equal(d.status, 200);
  assert.deepEqual(d.corps.agendas, []);
  assert.ok(d.corps.proposes.some((m) => m.agenda === ORLEANS), 'les agendas du Loiret sont proposés');
  assert.equal((await admin('T', '/agendas', { modele: 'inconnu' })).status, 400);
  assert.equal((await admin('T', '/agendas', { agenda: 'office-de-tourisme', nom: 'Office' })).status, 400);
  assert.equal((await admin('T', '/agendas', { agenda: VOISIN, nom: '' })).status, 400);
  const r = await admin('T', '/agendas', { agenda: `https://openagenda.com/agendas/${VOISIN}/events`, nom: 'Agenda voisin' });
  assert.equal(r.status, 201);
  assert.equal((await admin('T', '/agendas', { agenda: VOISIN, nom: 'Encore' })).status, 409, 'pas deux fois');
  const p = await admin('T', '/agendas', { modele: 'orleans-metropole' });
  assert.equal(p.status, 201);
  assert.deepEqual(p.corps.agendas.map((a) => [a.agenda, a.nom, a.modele]), [[VOISIN, 'Agenda voisin', null], [ORLEANS, 'Orléans Métropole', 'orleans-metropole']]);
  assert.ok(!p.corps.proposes.some((m) => m.agenda === ORLEANS), 'un agenda suivi n’est plus proposé');
});

test('cloisonnement : un autre territoire n’en voit rien, une mairie non plus', opts, async () => {
  const d = await admin('T2', '');
  assert.deepEqual(d.corps.agendas, []);
  const [a] = (await admin('T', '')).corps.agendas;
  const r = await admin('T2', `/agendas/${a.id}`, null, 'DELETE');
  assert.deepEqual([r.status, r.corps.agendas], [200, []]);
  assert.equal((await admin('T', '')).corps.agendas.length, 2, 'l’agenda de T est toujours là');
  assert.equal((await admin('A', '')).status, 403);
  const vus = await withContext(pool, { role: 'admin_commune', territoire: T, commune: A }, async (q) => [
    (await q.query('SELECT count(*)::int AS n FROM sortie_agenda')).rows[0].n,
    (await q.query('SELECT count(*)::int AS n FROM sortie')).rows[0].n,
  ]);
  assert.deepEqual(vus, [0, 0]);
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: A }, (q) => q.query(
    `INSERT INTO sortie_agenda (territoire_id, agenda, nom) VALUES ($1, '1', 'Intrus')`, [T],
  )));
});

test('lecture : lieu dans le rayon d’une commune gardé, loin ou sans lieu écarté et compté', opts, async () => {
  sources.set(VOISIN, [
    ev('1', 'Concert au château', ici(47.82, 1.72, 'Près-de-A')),
    ev('2', 'Expo lointaine', ici(48.9, 2.3, 'Paris')),
    ev('3', 'Sans coordonnées', { city: 'Quelque part' }),
    ev('4', 'Fête près de B', ici(47.92, 1.82, 'Près-de-B')),
    ev('5', 'Loto de Noël', ici(47.80, 1.70, 'Sortie A'), 3),
  ]);
  sources.set(ORLEANS, [
    ev('1', 'Concert au château', ici(47.82, 1.72, 'Près-de-A')), // même événement, partagé : même uid
    ev('11', 'Concert au Chateau', ici(47.82, 1.72, 'Près-de-A')), // autre uid, même jour, même titre
    ev('12', 'Bal du samedi', ici(47.81, 1.71, 'Près-de-A'), 5),
  ]);
  const r = await admin('T', '/lire', {});
  assert.equal(r.status, 200);
  const [voisin, orleans] = r.corps.agendas;
  assert.deepEqual([voisin.lus, voisin.gardes, voisin.loin, voisin.sans_lieu], [5, 3, 1, 1]);
  assert.deepEqual([orleans.lus, orleans.gardes], [3, 3]);
  assert.equal(voisin.doublons, 1, 'le loto, déjà dans l’agenda de A');
  assert.equal(orleans.doublons, 2, 'le concert partagé et sa copie');

  const a = await habitant('sortie-a');
  assert.equal(a.status, 200);
  assert.equal(a.corps.rayon_km, 10);
  assert.deepEqual(a.corps.evenements.map((e) => [e.titre, e.source]),
    [['Concert au château', 'openagenda'], ['Loto de Noël !', 'commune'], ['Bal du samedi', 'openagenda']]);
  assert.equal(a.corps.doublons, 3);
  const concert = a.corps.evenements[0];
  assert.equal(concert.agenda, 'Agenda voisin', 'le premier agenda ajouté l’emporte');
  assert.equal(concert.ville, 'Près-de-A');
  assert.ok(concert.distance_km > 2 && concert.distance_km < 4);
  assert.match(concert.lien, /^https:\/\/openagenda\.com\//);
  assert.ok(!('uid' in concert) && !('cle' in concert));
  assert.ok(a.corps.evenements.every((e) => e.titre !== 'Fête près de B'), 'hors du rayon de A');

  const b = await habitant('sortie-b');
  assert.ok(b.corps.evenements.some((e) => e.titre === 'Fête près de B'));
  // Mairie sans position : rien d’extérieur, et c’est dit.
  const c = await habitant('sortie-c');
  assert.equal(c.corps.mairie_situee, false);
  assert.ok(c.corps.evenements.every((e) => e.source !== 'openagenda'));
});

test('panne : rien n’est retiré, l’habitant et la console le voient ; retiré de la source ⇒ retiré', opts, async () => {
  sources.set(ORLEANS, null);
  const r = await admin('T', '/lire', {});
  const orleans = r.corps.agendas.find((x) => x.agenda === ORLEANS);
  assert.match(orleans.motif, /HTTP 503/);
  assert.equal(orleans.gardes, 3, 'les comptes de la dernière lecture réussie restent');
  const a = await habitant('sortie-a');
  assert.ok(a.corps.evenements.some((e) => e.titre === 'Bal du samedi'), 'les événements déjà lus restent');
  assert.deepEqual(a.corps.agendas.map((x) => [x.nom, x.en_panne]), [['Agenda voisin', false], ['Orléans Métropole', true]]);

  sources.set(ORLEANS, [ev('1', 'Concert au château', ici(47.82, 1.72))]);
  await admin('T', '/lire', {});
  const apres = await habitant('sortie-a');
  assert.ok(!apres.corps.evenements.some((e) => e.titre === 'Bal du samedi'));
  assert.equal(apres.corps.agendas[1].en_panne, false);
});

test('sans clé : rien n’est lu, l’état le dit', opts, async () => {
  const { rows } = await enSuperAdmin(url, (c) => c.query('SELECT count(*)::int AS n FROM sortie WHERE territoire_id = $1', [T]));
  const avant = rows[0].n;
  const res = await tacheSorties(pool, { territoire: T, fetch: fetchAgenda, cle: null });
  assert.ok(res.length === 2 && res.every((x) => !x.ok && /clé OpenAgenda/.test(x.motif)));
  const { rows: apres } = await enSuperAdmin(url, (c) => c.query('SELECT count(*)::int AS n FROM sortie WHERE territoire_id = $1', [T]));
  assert.equal(apres[0].n, avant);
});

test('ne plus suivre un agenda : ses événements disparaissent', opts, async () => {
  const d = await admin('T', '');
  const voisin = d.corps.agendas.find((x) => x.agenda === VOISIN);
  const r = await admin('T', `/agendas/${voisin.id}`, null, 'DELETE');
  assert.equal(r.status, 200);
  assert.ok(r.corps.proposes.every((m) => m.agenda !== VOISIN));
  const a = await habitant('sortie-a');
  assert.ok(a.corps.evenements.every((e) => e.agenda !== 'Agenda voisin'));
  assert.ok(a.corps.evenements.some((e) => e.titre === 'Loto de Noël !'));
});

test('tuile « Événements » par défaut, après « Marchés », dans la rubrique des « Marchés »', opts, async () => {
  const { rows } = await enSuperAdmin(url, (c) => c.query(
    `SELECT code, par_defaut, ordre_defaut, rubrique, ancre FROM module WHERE code IN ('sorties', 'marches') ORDER BY code`));
  const [marches, sorties] = rows;
  assert.deepEqual([sorties.par_defaut, sorties.ordre_defaut, sorties.ancre], [true, marches.ordre_defaut + 1, 'sorties']);
  assert.equal(sorties.rubrique, marches.rubrique);
});
