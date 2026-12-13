// Marchés du territoire (T27, décision 0057) : la mairie saisit ses marchés et
// annule une date avec un motif (journalisé) ; l’habitant voit ceux de toutes
// les communes servies de son territoire, jamais d’un autre territoire, ni un
// marché masqué ou fini ; une date annulée reste, marquée, avec son motif.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { ajouterJours, dateParis, jourIso } from '../../lib/marches.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(8901); const T2 = uid(8902); const T3 = uid(8903); const P = uid(8915);
const A = uid(8911); const B = uid(8912); const C = uid(8913); const Z = uid(8914);
const U = uid(8991);
const HOTE = 'marches.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
  Z: { utilisateur_id: U, role: 'admin_commune', territoire_id: T2, commune_id: Z },
  P: { utilisateur_id: U, role: 'admin_commune', territoire_id: T3, commune_id: P },
};

let pool; let serveur; let port;

async function nettoyer(c) {
  for (const t of [T, T2, T3]) {
    await c.query('DELETE FROM marche WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [t]);
  }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000891', 'CC Marchés', true), ($2, '999000892', 'CC Ailleurs marchés', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    // Territoire au SIREN des marchés proposés (data/marches-modeles.json), commune homonyme.
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '200070183', 'CC Marchés proposés', true) ON CONFLICT (id) DO NOTHING`, [T3]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude)
                   VALUES ($1, $2, '99895', 'Beaugency', 'marche-p', true, 'active', 47.78, 1.63) ON CONFLICT (id) DO NOTHING`, [P, T3]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
                     ($1, $5, '99891', 'Marché A', 'marche-a', true, 'active', 47.8, 1.7),
                     ($2, $5, '99892', 'Marché B', 'marche-b', true, 'active', 47.9, 1.8),
                     ($3, $5, '99893', 'Marché C', 'marche-c', true, 'importee', 47.85, 1.75),
                     ($4, $6, '99894', 'Marché Z', 'marche-z', true, 'active', 47.0, 1.0)
                   ON CONFLICT (id) DO NOTHING`, [A, B, C, Z, T, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'marches-8991@essai.invalid', 'Admin marchés') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/marche-a/', $2, $3, 'provisoire'), ($1, '/marche-z/', $4, $5, 'provisoire'),
                     ($1, '/marche-p/', $6, $7, 'provisoire')`, [HOTE, T, A, T2, Z, T3, P]);
    // Commune importée (pas encore servie) : son marché n’apparaît nulle part.
    await c.query(`INSERT INTO marche (territoire_id, commune_id, nom, lieu, jours, heure_debut, heure_fin) VALUES ($1, $2, 'Marché non servi', 'Place', '{1,2,3,4,5,6,7}', '08:00', '12:00')`, [T, C]);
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
  await enSuperAdmin(url, nettoyer);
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

const habitant = (commune) => http(HOTE, `/${commune}/api/marches`);
const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => http('127.0.0.1', chemin, { methode, corps, qui });
const TOUS = [1, 2, 3, 4, 5, 6, 7];
const SAMEDI = { nom: 'Marché du samedi', lieu: 'Place de l’église', jours: [6], heure_debut: '08:00', heure_fin: '12:30' };
let idA; let idB;

test('saisie par la mairie : refus de validation, création journalisée', opts, async () => {
  for (const [corps, motif] of [[{ ...SAMEDI, jours: [] }, /jour/], [{ ...SAMEDI, heure_fin: '07:00' }, /fin/], [{ ...SAMEDI, du: '2026-01-01' }, /période/]]) {
    const r = await admin('A', '/api/admin/marches', corps);
    assert.equal(r.status, 400);
    assert.match(r.corps.erreur, motif);
  }
  const r = await admin('A', '/api/admin/marches', { ...SAMEDI, jours: TOUS, nom: 'Marché quotidien' });
  assert.equal(r.status, 201, JSON.stringify(r.corps));
  idA = r.corps.id;
  idB = (await admin('B', '/api/admin/marches', { ...SAMEDI, latitude: 47.95, longitude: 1.85 })).corps.id;
  // Masqué, ou fini hier : jamais affiché à l’habitant.
  await admin('B', '/api/admin/marches', { ...SAMEDI, nom: 'Marché masqué', actif: false });
  const hier = ajouterJours(dateParis(), -1);
  await admin('B', '/api/admin/marches', { ...SAMEDI, nom: 'Marché d’été', jours: TOUS, du: ajouterJours(hier, -30), au: hier });
  await admin('Z', '/api/admin/marches', { ...SAMEDI, nom: 'Marché d’un autre territoire' });
  const l = (await admin('A', '/api/admin/marches')).corps.marches;
  assert.deepEqual(l.map((m) => m.nom), ['Marché quotidien'], 'la mairie ne voit que ses marchés');
  const j = await enSuperAdmin(url, (c) => c.query(`SELECT action FROM journal_admin WHERE cible = $1`, [idA]).then((x) => x.rows));
  assert.deepEqual(j.map((x) => x.action), ['marche.creer']);
});

test('une mairie n’écrit pas le marché d’une autre (RLS), ni son annulation', opts, async () => {
  assert.equal((await admin('A', `/api/admin/marches/${idB}`, SAMEDI, 'PUT')).status, 404);
  assert.equal((await admin('Z', `/api/admin/marches/${idA}/annulations`, { date: dateParis(), motif: 'Pirate' })).status, 404);
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U },
    (q) => q.query(`INSERT INTO marche (territoire_id, commune_id, nom, lieu, jours, heure_debut, heure_fin) VALUES ($1, $2, 'Pirate', 'X', '{1}', '08:00', '09:00')`, [T, B])), /row-level security/);
});

test('annulation : un jour de marché à venir, avec motif ; refus sinon ; rétablissement', opts, async () => {
  const demain = ajouterJours(dateParis(), 1);
  assert.equal((await admin('A', `/api/admin/marches/${idA}/annulations`, { date: demain, motif: '' })).status, 400);
  assert.match((await admin('A', `/api/admin/marches/${idA}/annulations`, { date: ajouterJours(dateParis(), -1), motif: 'Gel' })).corps.erreur, /passée/);
  let autre = ajouterJours(dateParis(), 1);
  while (jourIso(autre) === 6) autre = ajouterJours(autre, 1);
  assert.match((await admin('B', `/api/admin/marches/${idB}/annulations`, { date: autre, motif: 'Gel' })).corps.erreur, /pas de marché/);
  assert.equal((await admin('A', `/api/admin/marches/${idA}/annulations`, { date: demain, motif: 'Brocante sur la place' })).status, 200);
  const apres = ajouterJours(dateParis(), 2);
  assert.equal((await admin('A', `/api/admin/marches/${idA}/annulations`, { date: apres, motif: 'Essai' })).status, 200);
  assert.deepEqual((await admin('A', `/api/admin/marches/${idA}/annulations?date=${apres}`, null, 'DELETE')).corps, { retablie: true });
  const [m] = (await admin('A', '/api/admin/marches')).corps.marches;
  assert.deepEqual(m.annulations, [{ date: demain, motif: 'Brocante sur la place' }]);
  const j = await enSuperAdmin(url, (c) => c.query(`SELECT action FROM journal_admin WHERE cible = $1 ORDER BY id`, [idA]).then((x) => x.rows));
  assert.deepEqual(j.map((x) => x.action), ['marche.creer', 'marche.annuler', 'marche.annuler', 'marche.retablir']);
});

test('habitant : marchés des communes servies du territoire, avec commune, distance et date annulée', opts, async () => {
  const r = await habitant('marche-a');
  assert.equal(r.status, 200);
  assert.equal(r.corps.aujourdhui, dateParis());
  assert.equal(r.corps.territoire, 'CC Marchés');
  assert.deepEqual(r.corps.marches.map((m) => m.nom).sort(), ['Marché du samedi', 'Marché quotidien'],
    'ni masqué, ni fini, ni commune non servie, ni autre territoire');
  const q = r.corps.marches.find((m) => m.id === idA);
  assert.equal(q.ici, true);
  assert.equal(q.distance_km, 0);
  assert.equal(q.commune, 'Marché A');
  assert.equal(q.passages.length, 7);
  assert.deepEqual(q.passages.slice(0, 3).map((p) => [p.groupe, p.annule, p.motif]),
    [['aujourdhui', false, null], ['demain', true, 'Brocante sur la place'], ['semaine', false, null]]);
  const s = r.corps.marches.find((m) => m.id === idB);
  assert.equal(s.ici, false);
  assert.ok(s.distance_km > 0, 'distance depuis la mairie, vers le lieu du marché');
  assert.equal(s.passages.length, 1);
  assert.equal(jourIso(s.passages[0].date), 6);
  const z = await habitant('marche-z');
  assert.deepEqual(z.corps.marches.map((m) => m.nom), ['Marché d’un autre territoire']);
});

test('la fonction d’entrée ne rend rien hors du contexte public', opts, async () => {
  const n = await withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U },
    (q) => q.query('SELECT count(*)::int AS n FROM app.marches_territoire()').then((x) => x.rows[0].n));
  assert.equal(n, 0);
});

// Décision 0067 : marchés relevés par l’office de tourisme, proposés à la seule
// commune homonyme du territoire au bon SIREN, ajoutés par la mairie avec leur source.
test('marchés proposés : la bonne commune seulement, ajout en un clic, une fois', opts, async () => {
  const avant = (await admin('P', '/api/admin/marches')).corps.proposes;
  assert.deepEqual(avant.map((m) => m.id).sort(), ['beaugency-mardi', 'beaugency-mercredi', 'beaugency-samedi']);
  assert.deepEqual((await admin('A', '/api/admin/marches')).corps.proposes, [], 'autre territoire : rien');
  assert.equal((await admin('A', '/api/admin/marches/proposes', { modele: 'beaugency-mardi' })).status, 400);
  assert.equal((await admin('P', '/api/admin/marches/proposes', { modele: 'inconnu' })).status, 400);
  const r = await admin('P', '/api/admin/marches/proposes', { modele: 'beaugency-mardi' });
  assert.equal(r.status, 201, JSON.stringify(r.corps));
  assert.equal((await admin('P', '/api/admin/marches/proposes', { modele: 'beaugency-mardi' })).status, 400, 'pas deux fois');
  const apres = (await admin('P', '/api/admin/marches')).corps;
  assert.deepEqual(apres.proposes.map((m) => m.id).sort(), ['beaugency-mercredi', 'beaugency-samedi']);
  const m = apres.marches.find((x) => x.id === r.corps.id);
  assert.deepEqual([m.nom, m.lieu, m.jours, m.heure_debut, m.heure_fin, m.modele], ['Marché du mardi', 'Quartier Garambault', [2], '08:00', '12:00', 'beaugency-mardi']);
  assert.equal(m.source.url, 'https://www.tourisme-terresduvaldeloire.fr/marches/');
  const h = (await habitant('marche-p')).corps.marches.find((x) => x.id === r.corps.id);
  assert.deepEqual(h.source, m.source, 'l’habitant voit la source et la date du relevé');
  const j = await enSuperAdmin(url, (c) => c.query('SELECT action, detail FROM journal_admin WHERE cible = $1', [r.corps.id]).then((x) => x.rows));
  assert.deepEqual(j.map((x) => [x.action, x.detail.modele]), [['marche.creer', 'beaugency-mardi']]);
});

test('marché proposé : masqué, il garde sa source ; modifié, il la perd et ne revient pas', opts, async () => {
  const { marches } = (await admin('P', '/api/admin/marches')).corps;
  const m = marches.find((x) => x.modele === 'beaugency-mardi');
  const corps = { nom: m.nom, lieu: m.lieu, jours: m.jours, heure_debut: m.heure_debut, heure_fin: m.heure_fin };
  assert.equal((await admin('P', `/api/admin/marches/${m.id}`, { ...corps, actif: false }, 'PUT')).status, 200);
  let x = (await admin('P', '/api/admin/marches')).corps;
  assert.ok(x.marches.find((y) => y.id === m.id).source, 'masquer ne change rien de ce que dit la source');
  assert.ok(!x.proposes.some((p) => p.id === 'beaugency-mardi'), 'masqué : pas reproposé');
  assert.equal((await admin('P', `/api/admin/marches/${m.id}`, { ...corps, heure_fin: '12:30' }, 'PUT')).status, 200);
  x = (await admin('P', '/api/admin/marches')).corps;
  assert.equal(x.marches.find((y) => y.id === m.id).source, null, 'modifié : c’est la mairie qui le dit');
  assert.ok(!x.proposes.some((p) => p.id === 'beaugency-mardi'));
});
