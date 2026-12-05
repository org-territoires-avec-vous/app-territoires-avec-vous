// withContext (T04) : le contexte ne fuit pas d’une requête à l’autre sur la
// même connexion du pool, ni après une erreur.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { urlBase } from './aide.js';
import { withContext, envelopperPool } from '../../db/contexte.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
// UNE connexion : chaque withContext reprend forcément la même.
const poolPg = url ? new pg.Pool({ connectionString: url, max: 1 }) : null;
const pool = poolPg ? envelopperPool(poolPg) : null;
if (poolPg) after(() => poolPg.end());

const T = '00000000-0000-4000-8000-00000000f001';
const A = '00000000-0000-4000-8000-00000000f002';
const B = '00000000-0000-4000-8000-00000000f003';
const U = '00000000-0000-4000-8000-00000000f004';

const lire = (q) => q.query(
  `SELECT app.role() AS role, app.territoire() AS territoire, app.commune() AS commune, app.utilisateur() AS utilisateur,
          pg_backend_pid() AS pid`,
).then((r) => r.rows[0]);

async function brut() {
  const c = await poolPg.connect();
  try {
    const { rows } = await c.query(
      `SELECT pg_backend_pid() AS pid, current_setting('app.role', true) AS role,
              current_setting('app.commune_id', true) AS commune, current_setting('app.territoire_id', true) AS territoire`,
    );
    return rows[0];
  } finally {
    c.release();
  }
}

test('le contexte est posé pour la transaction, puis disparaît', opts, async () => {
  const dedans = await withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U }, lire);
  assert.deepEqual({ ...dedans, pid: undefined }, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U, pid: undefined });
  const apres = await brut();
  assert.equal(apres.pid, dedans.pid, 'même connexion du pool');
  assert.ok(!apres.role && !apres.commune && !apres.territoire, `contexte résiduel : ${JSON.stringify(apres)}`);
});

test('deux requêtes successives sur la même connexion ne partagent rien', opts, async () => {
  const a = await withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U }, lire);
  const b = await withContext(pool, { role: 'admin_territoire', territoire: T }, lire);
  assert.equal(a.pid, b.pid);
  assert.equal(b.commune, null, 'la commune de la requête précédente ne doit pas survivre');
  assert.equal(b.utilisateur, null);
  const c = await withContext(pool, { role: 'public', territoire: T, commune: B }, lire);
  assert.equal(c.commune, B);
});

test('après une erreur, la transaction est annulée et le contexte effacé', opts, async () => {
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: A }, async (q) => {
    await q.query('SELECT 1');
    throw new Error('panne métier');
  }), /panne métier/);
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: A }, (q) => q.query('SELECT 1/0')), /division/);
  const apres = await brut();
  assert.ok(!apres.role && !apres.commune, `contexte résiduel : ${JSON.stringify(apres)}`);
  const d = await withContext(pool, { role: 'super_admin' }, lire);
  assert.equal(d.commune, null);
});

test('un contexte invalide est refusé avant toute requête', opts, async () => {
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T }, lire), /commune requise/);
  await assert.rejects(withContext(poolPg, { role: 'super_admin' }, lire), /pool attendu/);
});
