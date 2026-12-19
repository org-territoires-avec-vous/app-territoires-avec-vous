// Console du territoire (T08) : activer une commune, inviter ses admins, publier
// dans le canal « Territoire », intervenir (journalisé) — et ce que l’admin du
// territoire ne peut PAS faire : publier dans le fil d’une commune, toucher à son
// accueil, créer un super-admin.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { urlBase, poserContexte, essai } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T1 = uid(8001); const T2 = uid(8002);
const A = uid(8011); const B = uid(8012); const C = uid(8013); const D = uid(8014);
const U = uid(8041);
const PUB_A = uid(8051);
const ADMIN = { utilisateur_id: U, role: 'admin_territoire', territoire_id: T1, commune_id: null };
const run = `${Date.now()}`;

const mails = [];
let pool; let serveur; let base;

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query('DELETE FROM publication WHERE territoire_id = ANY($1)', [[T1, T2]]);
    await c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T1, T2]]);
    await c.query('DELETE FROM role_attribution WHERE territoire_id = ANY($1)', [[T1, T2]]);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000801', 'Console 1', true), ($2, '999000802', 'Console 2', true)
                   ON CONFLICT (id) DO NOTHING`, [T1, T2]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive) VALUES
                     ($1, $5, '99801', 'Console A', 'console-a', true), ($2, $5, '99802', 'Console B', 'console-b', true),
                     ($4, $5, '99804', 'Console D', 'console-d', true), ($3, $6, '99803', 'Console C', 'console-c', true)
                   ON CONFLICT (id) DO NOTHING`, [A, B, C, D, T1, T2]);
    // État de départ connu (les communes sont conservées d’un passage à l’autre).
    await c.query(`UPDATE commune SET statut = 'importee' WHERE id = ANY($1)`, [[A, B, C, D]]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('console.essai.invalid', '/console-a/', $1, $2, 'provisoire')`, [T1, A]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'territoire-8041@essai.invalid', 'Admin T1') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO publication (id, territoire_id, commune_id, canal, type, titre, corps, statut)
                   VALUES ($1, $2, $3, 'commune', 'actualite', 'Actu A', 'Essai', 'publiee')`, [PUB_A, T1, A]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool,
    hotePlateforme: '127.0.0.1',
    authentifier: async (req) => (req.get('x-essai-role') === 'admin_territoire' ? ADMIN : null),
    envoyerMail: async (m) => { mails.push(m); },
    recupererEpci: async () => { throw new Error('hors ligne'); },
    sourcesFiche: sourcesHorsLigne,
  }).listen(0);
  base = `http://127.0.0.1:${serveur.address().port}`;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, async (c) => {
    await c.query('DELETE FROM publication WHERE territoire_id = ANY($1)', [[T1, T2]]);
    await c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T1, T2]]);
    await c.query('DELETE FROM role_attribution WHERE territoire_id = ANY($1)', [[T1, T2]]);
  });
});

const api = (chemin, corps = null, methode = corps ? 'POST' : 'GET') => fetch(base + chemin, {
  method: methode,
  headers: { 'x-essai-role': 'admin_territoire', ...(corps ? { 'content-type': 'application/json' } : {}) },
  body: corps ? JSON.stringify(corps) : undefined,
});

// Lignes du journal d’intervention pour une action (lues en super-admin).
const journal = (action) => enSuperAdmin(url, (c) => c.query(
  'SELECT commune_id, cible, intervention FROM journal_admin WHERE territoire_id = $1 AND action = $2 AND le > now() - interval \'1 minute\'',
  [T1, action],
).then((r) => r.rows));

test('liste : les communes de son territoire, pas celles d’un autre', opts, async () => {
  const { lignes } = await (await api('/api/admin/territoire/communes')).json();
  const ids = lignes.map((l) => l.id);
  assert.ok(ids.includes(A) && ids.includes(B) && ids.includes(D));
  assert.ok(!ids.includes(C));
});

test('activer une commune : en arrivée, une seule fois, journalisé ; 404 ailleurs', opts, async () => {
  const avant = (await journal('commune.activer')).filter((l) => l.commune_id === B).length;
  const r = await api(`/api/admin/territoire/communes/${B}/activer`, {});
  assert.equal(r.status, 200);
  assert.equal((await r.json()).statut, 'en_arrivee');
  assert.equal((await api(`/api/admin/territoire/communes/${B}/activer`, {})).status, 409);
  assert.equal((await api(`/api/admin/territoire/communes/${C}/activer`, {})).status, 404);
  const j = await journal('commune.activer');
  assert.equal(j.filter((l) => l.commune_id === B).length, avant + 1, 'une ligne, pas de trace du refus');
  assert.ok(j.every((l) => l.intervention));
});

test('inviter deux admins : comptes, rôle admin_commune, e-mail avec l’adresse de la commune', opts, async () => {
  mails.length = 0;
  for (const n of [1, 2]) {
    const email = `invite-${n}-${run}@essai.invalid`;
    const r = await api(`/api/admin/territoire/communes/${A}/admins`, { email, nom: `Invité ${n}` });
    assert.equal(r.status, 201);
  }
  assert.equal(mails.length, 2);
  assert.ok(mails.every((m) => m.texte.includes('https://console.essai.invalid/console-a/connexion')));
  assert.ok(mails.every((m) => !m.texte.includes("'")), 'apostrophe typographique');
  const roles = await enSuperAdmin(url, (c) => c.query(
    `SELECT ra.role FROM role_attribution ra JOIN utilisateur u ON u.id = ra.utilisateur_id
      WHERE ra.commune_id = $1 AND u.email LIKE $2`, [A, `invite-%-${run}@essai.invalid`],
  ).then((x) => x.rows));
  assert.deepEqual(roles.map((x) => x.role), ['admin_commune', 'admin_commune']);
  assert.equal((await journal('admin.inviter')).filter((l) => l.cible?.endsWith(`${run}@essai.invalid`)).length, 2);
});

test('inviter : 400 sur requête invalide, 409 sans adresse, 404 ailleurs, rien de journalisé', opts, async () => {
  const avant = (await journal('admin.inviter')).length;
  assert.equal((await api(`/api/admin/territoire/communes/${A}/admins`, { email: 'pas-une-adresse', nom: 'X' })).status, 400);
  assert.equal((await api(`/api/admin/territoire/communes/${A}/admins`, { email: `x-${run}@essai.invalid` })).status, 400);
  assert.equal((await api(`/api/admin/territoire/communes/${D}/admins`, { email: `d-${run}@essai.invalid`, nom: 'D' })).status, 409);
  assert.equal((await api(`/api/admin/territoire/communes/${C}/admins`, { email: `c-${run}@essai.invalid`, nom: 'C' })).status, 404);
  assert.equal((await journal('admin.inviter')).length, avant);
});

async function voitPublic(commune, territoire, id) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    await poserContexte(c, { role: 'public', territoire, commune });
    return (await c.query('SELECT 1 FROM publication WHERE id = $1', [id])).rowCount === 1;
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    await c.end();
  }
}

test('publier dans le canal Territoire : sélection ou toutes les communes', opts, async () => {
  const r1 = await api('/api/admin/territoire/publications', { titre: 'Pour A', corps: 'Essai', communes: [A] });
  assert.equal(r1.status, 201);
  const { id: ciblee } = await r1.json();
  assert.equal(await voitPublic(A, T1, ciblee), true, 'commune visée');
  assert.equal(await voitPublic(B, T1, ciblee), false, 'commune non visée');
  assert.equal(await voitPublic(C, T2, ciblee), false, 'autre territoire');

  const r2 = await api('/api/admin/territoire/publications', { type: 'evenement', titre: 'Pour tous', corps: 'Essai', debut: new Date(Date.now() + 86400_000).toISOString() });
  assert.equal(r2.status, 201);
  const { id: toutes } = await r2.json();
  assert.equal(await voitPublic(A, T1, toutes), true);
  assert.equal(await voitPublic(B, T1, toutes), true);
  assert.equal(await voitPublic(C, T2, toutes), false);

  const canal = await enSuperAdmin(url, (c) => c.query('SELECT canal, commune_id FROM publication WHERE id = $1', [toutes]).then((x) => x.rows[0]));
  assert.deepEqual(canal, { canal: 'territoire', commune_id: null });
});

test('publier : commune d’un autre territoire ou requête invalide ⇒ 400, rien de créé', opts, async () => {
  const compter = () => enSuperAdmin(url, (c) => c.query('SELECT count(*)::int n FROM publication WHERE territoire_id = $1', [T1]).then((x) => x.rows[0].n));
  const avant = await compter();
  assert.equal((await api('/api/admin/territoire/publications', { titre: 'X', corps: 'X', communes: [C] })).status, 400);
  assert.equal((await api('/api/admin/territoire/publications', { titre: 'X', corps: 'X', communes: ['pas-un-uuid'] })).status, 400);
  assert.equal((await api('/api/admin/territoire/publications', { titre: '', corps: 'X' })).status, 400);
  assert.equal((await api('/api/admin/territoire/publications', { titre: 'X', corps: 'X', type: 'autre' })).status, 400);
  assert.equal(await compter(), avant);
});

test('modérer : archiver une publication d’une commune, journalisé', opts, async () => {
  assert.equal((await api(`/api/admin/territoire/communes/${B}/publications/${PUB_A}/archiver`, {})).status, 404, 'publication d’une autre commune');
  assert.equal((await api(`/api/admin/territoire/communes/${A}/publications/${PUB_A}/archiver`, {})).status, 200);
  const statut = await enSuperAdmin(url, (c) => c.query('SELECT statut FROM publication WHERE id = $1', [PUB_A]).then((x) => x.rows[0].statut));
  assert.equal(statut, 'archivee');
  assert.ok((await journal('publication.archiver')).some((l) => l.cible === PUB_A && l.commune_id === A && l.intervention));
});

test('lire un signalement d’une commune : intervention journalisée', opts, async () => {
  const S = uid(8061); const K = uid(8062);
  await enSuperAdmin(url, async (c) => {
    await c.query('DELETE FROM signalement WHERE id = $1', [S]);
    await c.query('DELETE FROM signalement_categorie WHERE id = $1', [K]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, ordre) VALUES ($1, $2, $3, 'Voirie', 1)`, [K, T1, A]);
    await c.query(`INSERT INTO signalement (id, territoire_id, commune_id, categorie_id, description) VALUES ($1, $2, $3, $4, 'Essai')`, [S, T1, A, K]);
  });
  try {
    assert.equal((await api(`/api/admin/signalements/${S}`)).status, 200);
    const j = await enSuperAdmin(url, (c) => c.query(
      'SELECT intervention FROM journal_admin WHERE cible = $1', [S],
    ).then((x) => x.rows));
    assert.ok(j.length >= 1 && j.every((l) => l.intervention));
  } finally {
    await enSuperAdmin(url, async (c) => {
      await c.query('DELETE FROM signalement WHERE id = $1', [S]);
      await c.query('DELETE FROM signalement_categorie WHERE id = $1', [K]);
    });
  }
});

// Ce que la base refuse à l’admin du territoire, même avec la commune en contexte
// (c’est-à-dire dans les conditions exactes d’une intervention).
test('la base refuse : fil communal, accueil de la commune, super-admin', opts, async () => {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  const refuse = (sql, params) => essai(c, () => c.query(sql, params).then(
    () => assert.fail(`accepté : ${sql}`),
    (e) => assert.equal(e.code, '42501', `${sql} : ${e.message}`),
  ));
  try {
    await c.query('BEGIN');
    await poserContexte(c, { role: 'admin_territoire', territoire: T1, commune: A, utilisateur: U });
    await refuse(`INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps) VALUES ($1, $2, 'commune', 'actualite', 'X', 'X')`, [T1, A]);
    await refuse(`INSERT INTO tuile (territoire_id, commune_id, module, zone, ordre) VALUES ($1, $2, 'essai', 'accueil', 1)`, [T1, A]);
    await refuse(`INSERT INTO commune_preference (commune_id, territoire_id) VALUES ($1, $2)`, [A, T1]);
    await refuse(`INSERT INTO publication_relai (publication_id, territoire_id, commune_id) VALUES ($1, $2, $3)`, [PUB_A, T1, A]);
    await refuse(`INSERT INTO role_attribution (utilisateur_id, role) VALUES ($1, 'super_admin')`, [U]);
    await refuse(`INSERT INTO role_attribution (utilisateur_id, role, territoire_id) VALUES ($1, 'admin_territoire', $2)`, [U, T1]);
    // Ce qui reste permis : modérer une publication du fil communal.
    await essai(c, async () => {
      const r = await c.query(`UPDATE publication SET statut = 'archivee' WHERE id = $1`, [PUB_A]);
      assert.equal(r.rowCount, 1);
    });
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    await c.end();
  }
});
