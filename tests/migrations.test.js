import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listerMigrations } from '../db/migrate.js';

function dossier(fichiers) {
  const d = mkdtempSync(join(tmpdir(), 'migr-'));
  for (const [nom, sql] of Object.entries(fichiers)) writeFileSync(join(d, nom), sql);
  return d;
}

test('les migrations du dépôt sont valides et ordonnées', () => {
  const m = listerMigrations();
  assert.ok(m.length >= 1);
  assert.deepEqual(m.map((x) => x.nom), [...m.map((x) => x.nom)].sort());
});

test('ordre numérique, empreinte stable', () => {
  const m = listerMigrations(dossier({ '0002_b.sql': 'SELECT 2;', '0001_a.sql': 'SELECT 1;' }));
  assert.deepEqual(m.map((x) => x.nom), ['0001_a.sql', '0002_b.sql']);
  assert.match(m[0].empreinte, /^[0-9a-f]{64}$/);
});

test('nom invalide, numéro en double, fichier vide : refusés', () => {
  assert.throws(() => listerMigrations(dossier({ '1_a.sql': 'SELECT 1;' })), /Nom de migration invalide/);
  assert.throws(() => listerMigrations(dossier({ '0001_a.sql': 'SELECT 1;', '0001_b.sql': 'SELECT 1;' })), /en double/);
  assert.throws(() => listerMigrations(dossier({ '0001_a.sql': '  \n' })), /vide/);
});
