// Contrôle statique « aucune requête hors de withContext » (T04).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fautesSql, verifier } from '../scripts/check-sql.js';
import { normaliserContexte } from '../db/contexte.js';

test('accès directs à la base : refusés', () => {
  for (const l of ["import pg from 'pg';", "const pg = await import('pg');", 'pool.query(sql)', 'client.query(sql)',
    'obtenirPool().query(sql)', 'await p.connect()', 'envelopperPool(x)']) {
    assert.ok(fautesSql(l).length > 0, l);
  }
});

test('la poignée q de withContext et les commentaires : admis', () => {
  for (const l of ['await q.query(`SELECT 1`)', '(q) => q.query(sql, [id])', '// pool.query(sql) interdit']) {
    assert.deepEqual(fautesSql(l), [], l);
  }
});

test('le dépôt ne contient aucune requête hors de withContext', () => {
  assert.deepEqual(verifier(join(import.meta.dirname, '..')), []);
});

test('un fichier fautif est nommé avec sa ligne ; db/contexte.js est autorisé', () => {
  const d = mkdtempSync(join(tmpdir(), 'sql-'));
  mkdirSync(join(d, 'routes'));
  mkdirSync(join(d, 'db'));
  writeFileSync(join(d, 'routes', 'x.js'), '// ok\nconst r = await pool.query("SELECT 1");\n');
  writeFileSync(join(d, 'db', 'contexte.js'), "import pg from 'pg';\nclient.query('x');\n");
  assert.deepEqual(verifier(d), ['routes/x.js:2 : appel .query( ailleurs que sur q hors de withContext']);
});

test('contexte invalide : erreur de programmation, jamais un contexte vide', () => {
  const t = '00000000-0000-4000-8000-000000000001';
  const c = '00000000-0000-4000-8000-000000000002';
  assert.throws(() => normaliserContexte({ role: 'pirate', territoire: t }), /rôle inconnu/);
  assert.throws(() => normaliserContexte({ role: 'admin_commune', territoire: t, commune: "x' OR 1=1" }), /UUID/);
  assert.throws(() => normaliserContexte({ role: 'admin_commune', territoire: t }), /commune requise/);
  assert.throws(() => normaliserContexte({ role: 'admin_territoire' }), /territoire requis/);
  assert.deepEqual(normaliserContexte({ role: 'super_admin' }), { role: 'super_admin', territoire: '', commune: '', utilisateur: '' });
  assert.equal(normaliserContexte({ role: 'public', territoire: t, commune: c }).commune, c);
});
