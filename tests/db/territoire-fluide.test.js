// Le territoire côté habitant (décision 0037) : communes du territoire, suivi
// des actualités d’autres communes et notifications. Cloisonnement : rien hors
// du territoire de l’adresse, rien d’une commune non servie, rien de non publié.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T1 = uid(6401); const T2 = uid(6402);
const A = uid(6411); const B = uid(6412); const C = uid(6413); const D = uid(6414);
const U = uid(6441);
const HOTE = 'fluide.essai.invalid';
const ADMINS = {
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T1, commune_id: B },
  C: { utilisateur_id: U, role: 'admin_commune', territoire_id: T2, commune_id: C },
  D: { utilisateur_id: U, role: 'admin_commune', territoire_id: T1, commune_id: D },
};
const envois = [];
const envoyerPush = async (a, charge) => { envois.push({ endpoint: a.endpoint, id: charge.id, adresse: charge.adresse }); };
let pool; let serveur; let port;

async function nettoyer(c) {
  await c.query('DELETE FROM publication WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM push_abonnement WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T1, T2]]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000641', 'Territoire fluide', true), ($2, '999000642', 'Autre territoire fluide', true)
                   ON CONFLICT (id) DO NOTHING`, [T1, T2]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $5, '99641', 'Fluide A', 'fluide-a', true, 'active'), ($2, $5, '99642', 'Fluide B', 'fluide-b', true, 'en_arrivee'),
                     ($3, $6, '99643', 'Fluide C', 'fluide-c', true, 'active'), ($4, $5, '99644', 'Fluide D', 'fluide-d', true, 'importee')
                   ON CONFLICT (id) DO NOTHING`, [A, B, C, D, T1, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'fluide-6441@essai.invalid', 'Admin fluide') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/fluide-a/', $2, $3, 'provisoire'), ($1, '/fluide-b/', $2, $4, 'provisoire'),
                     ($1, '/fluide-c/', $5, $6, 'provisoire'), ($1, '/fluide-d/', $2, $7, 'provisoire')`, [HOTE, T1, A, B, T2, C, D]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', envoyerPush, clePush: 'cle-essai', sourcesFiche: sourcesHorsLigne, envoyerMail: async () => {},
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

function http(hote, chemin, { corps = null, qui = null } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { host: hote };
    if (corps !== null) headers['content-type'] = 'application/json';
    if (qui) headers['x-essai'] = qui;
    const req = request({ host: '127.0.0.1', port, path: chemin, method: corps ? 'POST' : 'GET', headers }, (res) => {
      const m = [];
      res.on('data', (x) => m.push(x));
      res.on('end', () => { const t = Buffer.concat(m).toString('utf8'); resolve({ status: res.statusCode, corps: t.startsWith('{') ? JSON.parse(t) : t }); });
    });
    req.on('error', reject);
    req.end(corps === null ? undefined : JSON.stringify(corps));
  });
}
const admin = (qui, chemin, corps) => http('127.0.0.1', chemin, { corps, qui });
const habitant = (commune, chemin, corps = null) => http(HOTE, `/fluide-${commune}/${chemin}`, { corps });
const sub = (endpoint, suivies, ma = false, mon = false) => ({ endpoint, keys: { p256dh: 'BCle', auth: 'auth' }, ma_commune: ma, mon_territoire: mon, communes_suivies: suivies });

test('communes du territoire : servies, du territoire de l’adresse, avec leur adresse', opts, async () => {
  const r = await habitant('a', 'api/territoire/communes');
  assert.equal(r.status, 200);
  assert.equal(r.corps.territoire, 'Territoire fluide');
  assert.deepEqual(r.corps.communes.map((c) => [c.nom, c.chemin, c.ici]), [['Fluide A', '/fluide-a/', true], ['Fluide B', '/fluide-b/', false]]);
  assert.deepEqual((await habitant('c', 'api/territoire/communes')).corps.communes.map((c) => c.nom), ['Fluide C']);
});

test('actualités suivies : celles de B publiées ; rien de C (autre territoire), de D (non servie), ni de A', opts, async () => {
  const pb = await admin('B', '/api/admin/publications', { titre: 'Fête de B', corps: 'Samedi.' });
  await admin('B', '/api/admin/publications', { titre: 'Brouillon de B', corps: 'X', brouillon: true });
  const pc = await admin('C', '/api/admin/publications', { titre: 'De C', corps: 'X' });
  const pd = await admin('D', '/api/admin/publications', { titre: 'De D', corps: 'X' });
  assert.equal(pb.status, 201); assert.equal(pc.status, 201); assert.equal(pd.status, 201);
  const r = await habitant('a', `api/publications?onglet=suivies&communes=${[A, B, C, D].join(',')}`);
  assert.deepEqual(r.corps.publications.map((p) => [p.titre, p.commune]), [['Fête de B', 'Fluide B']]);
  assert.deepEqual((await habitant('a', 'api/publications?onglet=suivies&communes=pas-un-uuid')).corps.publications, []);
  assert.deepEqual((await habitant('c', `api/publications?onglet=suivies&communes=${B}`)).corps.publications, [], 'C ne lit pas B');
});

test('abonnement : seules les communes du territoire sont suivies ; notification des abonnés qui suivent', opts, async () => {
  assert.equal((await habitant('a', 'api/push/abonnement', sub('https://push.essai.invalid/a-suit-b', [B, C, D, A]))).status, 200);
  assert.equal((await habitant('c', 'api/push/abonnement', sub('https://push.essai.invalid/c-suit-b', [B]))).status, 200);
  assert.equal((await habitant('a', 'api/push/abonnement', sub('https://push.essai.invalid/x', ['pas-un-uuid']))).status, 400);
  const enBase = await enSuperAdmin(url, (c) => c.query(`SELECT endpoint, communes_suivies FROM push_abonnement WHERE territoire_id = ANY($1) ORDER BY endpoint`, [[T1, T2]]).then((x) => x.rows));
  assert.deepEqual(enBase, [
    { endpoint: 'https://push.essai.invalid/a-suit-b', communes_suivies: [B] },
    { endpoint: 'https://push.essai.invalid/c-suit-b', communes_suivies: [] },
  ]);
  envois.length = 0;
  const p = await admin('B', '/api/admin/publications', { titre: 'Alerte de B', corps: 'X', notifier: true });
  assert.deepEqual(envois.map((e) => e.endpoint), ['https://push.essai.invalid/a-suit-b']);
  assert.equal(p.corps.notification.envoyes, 1);
  // Touchée depuis A, la notification ouvre B (sa commune), pas A.
  assert.deepEqual(envois[0].adresse, await enSuperAdmin(url, (c) => c.query(`SELECT hote, chemin FROM domaine WHERE commune_id = $1`, [B]).then((x) => x.rows[0])));
  // Désabonnement : plus aucune commune suivie.
  assert.equal((await habitant('a', 'api/push/desabonnement', { endpoint: 'https://push.essai.invalid/a-suit-b' })).status, 200);
  envois.length = 0;
  await admin('B', '/api/admin/publications', { titre: 'Encore B', corps: 'X', notifier: true });
  assert.deepEqual(envois, []);
});
