// Limites de débit en base (décision 0078, migration 0059).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connecter, urlBase } from './aide.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { creerLimite, purgerLimites } from '../../lib/limite.js';

const url = urlBase('DATABASE_URL');
const urlMigrateur = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url && urlMigrateur ? false : 'base absente' };
let pool;
const T = '00000000-0000-4000-8000-000000000001';
const C = '00000000-0000-4000-8000-000000000002';
const essayer = (limite, cle) => withContext(pool, { role: 'public', territoire: T, commune: C }, (q) => limite(q, cle));

before(() => { if (!opts.skip) pool = creerPool(url); });
after(async () => { await pool?.fermer(); });

test('au-delà de max : refusé, et un refus ne compte pas', opts, async () => {
  const l = creerLimite({ nom: 'essai-max', max: 2, fenetreMs: 3600_000 });
  assert.deepEqual([await essayer(l, '203.0.113.7|x'), await essayer(l, '203.0.113.7|x'), await essayer(l, '203.0.113.7|x'), await essayer(l, '203.0.113.7|x')], [true, true, false, false]);
  assert.equal(await essayer(l, '203.0.113.8|x'), true, 'une autre clé a son propre compteur');
  const m = creerLimite({ nom: 'essai-autre', max: 2, fenetreMs: 3600_000 });
  assert.equal(await essayer(m, '203.0.113.7|x'), true, 'une autre limite aussi');
});

test('aucune adresse IP en base, et tav_app ne lit pas la table', opts, async () => {
  const proprio = await connecter(urlMigrateur);
  try {
    const { rows } = await proprio.query('SELECT cle FROM limite_debit');
    assert.ok(rows.length > 0);
    for (const r of rows) {
      assert.match(r.cle, /^[0-9a-f]{64}$/);
      assert.doesNotMatch(r.cle, /203\.0\.113/);
    }
  } finally {
    await proprio.end();
  }
  const app = await connecter(url);
  // Selon les privilèges : lecture refusée, ou RLS sans aucune ligne. Les deux protègent.
  try {
    const n = await app.query('SELECT count(*)::int AS n FROM limite_debit').then((r) => r.rows[0].n, (e) => (/permission/i.test(e.message) ? 0 : Promise.reject(e)));
    assert.equal(n, 0);
  } finally {
    await app.end();
  }
});

test('arguments invalides : erreur, jamais « autorisé »', opts, async () => {
  await assert.rejects(withContext(pool, { role: 'public', territoire: T, commune: C }, (q) => q.query('SELECT app.limite_debit($1, 0, 60)', ['x'])), /arguments invalides/);
});

test('purge : une fenêtre finie s’efface, une fenêtre en cours reste', opts, async () => {
  const proprio = await connecter(urlMigrateur);
  try {
    await proprio.query(`INSERT INTO limite_debit (cle, fenetre, compte, expire) VALUES (repeat('a', 64), now() - interval '3 hours', 1, now() - interval '1 hour')`);
    const avant = (await proprio.query('SELECT count(*)::int AS n FROM limite_debit')).rows[0].n;
    assert.ok(await purgerLimites(pool) >= 1);
    const apres = (await proprio.query('SELECT count(*)::int AS n FROM limite_debit')).rows[0].n;
    assert.equal(apres, avant - 1);
  } finally {
    await proprio.end();
  }
});
