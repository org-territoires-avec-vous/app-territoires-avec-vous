// Tests contre un vrai PostgreSQL (CI : conteneur de service postgres:16).
// Sans DATABASE_MIGRATOR_URL, ils sont sautés : `npm test` ne dépend d’aucun service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { appliquerMigrations } from '../../db/migrate.js';

const url = process.env.DATABASE_MIGRATOR_URL;
// En CI, le job « base » pose EXIGER_BASE=1 : une URL oubliée ferait sauter ces
// tests, donc les verdirait sans rien mesurer.
if (!url && process.env.EXIGER_BASE === '1') {
  throw new Error('EXIGER_BASE=1 mais DATABASE_MIGRATOR_URL absente.');
}
const opts = { skip: url ? false : 'DATABASE_MIGRATOR_URL absente' };

async function avecClient(fn) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

test('PostgreSQL 16', opts, () => avecClient(async (c) => {
  const { rows } = await c.query('SHOW server_version_num');
  assert.ok(Number(rows[0].server_version_num) >= 160000, `version ${rows[0].server_version_num}`);
}));

test('les migrations du dépôt sont appliquées, et rejouables sans effet', opts, () => avecClient(async (c) => {
  await appliquerMigrations(c);
  assert.deepEqual(await appliquerMigrations(c), []);
  const { rows } = await c.query("SELECT 1 FROM pg_namespace WHERE nspname = 'app'");
  assert.equal(rows.length, 1);
}));

test('une migration en échec ne laisse rien ; une migration modifiée est refusée', opts, () => avecClient(async (c) => {
  const schema = `essai_${process.pid}`;
  const d = mkdtempSync(join(tmpdir(), 'migr-db-'));
  const nom = `9001_${schema}.sql`;
  try {
    writeFileSync(join(d, nom), `CREATE SCHEMA ${schema}; SELECT 1/0;`);
    await assert.rejects(appliquerMigrations(c, { dossier: d }), /Échec de la migration/);
    const absent = await c.query('SELECT 1 FROM pg_namespace WHERE nspname = $1', [schema]);
    assert.equal(absent.rows.length, 0, 'la transaction doit être annulée');

    writeFileSync(join(d, nom), `CREATE SCHEMA ${schema};`);
    assert.deepEqual(await appliquerMigrations(c, { dossier: d }), [nom]);
    writeFileSync(join(d, nom), `CREATE SCHEMA ${schema}; -- modifiée`);
    await assert.rejects(appliquerMigrations(c, { dossier: d }), /modifiée après application/);
  } finally {
    await c.query(`DROP SCHEMA IF EXISTS ${schema}`);
    await c.query('DELETE FROM migration.appliquee WHERE nom = $1', [nom]);
  }
}));
