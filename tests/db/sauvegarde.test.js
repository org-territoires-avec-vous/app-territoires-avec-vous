// Sauvegarde et restauration (T21, décision 0059). La RLS forcée s’applique
// au propriétaire : pg_dump nu échoue, et pg_dump --enable-row-security sans
// contexte réussit avec des tables vides. scripts/sauvegarder.js copie en
// contexte super-admin et compte les lignes réelles dans la même image ;
// scripts/comparer-restauration.js exige ces comptes à l’identique.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { urlBase } from './aide.js';
import { compterLignes } from '../../scripts/lignes.js';

const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: urlProprietaire ? false : 'DATABASE_MIGRATOR_URL absente' };
const env = { ...process.env, DATABASE_MIGRATOR_URL: urlProprietaire };
const lancer = (script, ...args) => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });

let dossier; let dump;
before(() => {
  if (!urlProprietaire) return;
  dossier = mkdtempSync(join(tmpdir(), 'tav-sauvegarde-'));
  dump = join(dossier, 'tav.dump');
});

async function avecProprietaire(fn) {
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

test('pg_dump nu échoue sur la RLS forcée : la procédure ne peut pas être celle-là', opts, () => {
  const r = spawnSync('pg_dump', ['-Fc', '-f', join(dossier, 'nu.dump'), urlProprietaire], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /row-level security/);
});

test('sauvegarde : réussit, couvre chaque table, et ses comptes sont les comptes réels', opts, async () => {
  const r = lancer('scripts/sauvegarder.js', dump);
  assert.equal(r.status, 0, r.stderr);
  const lignes = JSON.parse(readFileSync(`${dump}.lignes.json`, 'utf8'));
  const reels = await avecProprietaire(async (c) => {
    await c.query('BEGIN');
    try { return await compterLignes(c); } finally { await c.query('ROLLBACK'); }
  });
  assert.deepEqual(lignes, reels);
  assert.ok(lignes['public.territoire'] >= 0 && lignes['migration.appliquee'] > 0);
  // Chaque table a ses données dans la copie.
  const liste = spawnSync('pg_restore', ['-l', dump], { encoding: 'utf8' });
  assert.equal(liste.status, 0, liste.stderr);
  for (const t of Object.keys(lignes)) {
    const [schema, nom] = t.split('.');
    assert.match(liste.stdout, new RegExp(`TABLE DATA ${schema} ${nom} `), `${t} absente de la copie`);
  }
});

test('après la sauvegarde, la RLS est toujours forcée partout (FORCE levé puis annulé)', opts, async () => {
  const { rows } = await avecProprietaire((c) => c.query(`
    SELECT c.relname FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
     WHERE c.relkind = 'r' AND s.nspname = 'public' AND c.relrowsecurity AND NOT c.relforcerowsecurity`));
  assert.deepEqual(rows, []);
});

test('comparaison : identique ⇒ 0 ; une ligne de moins dans la base ⇒ échec qui nomme la table', opts, () => {
  const fichier = `${dump}.lignes.json`;
  const ok = lancer('scripts/comparer-restauration.js', fichier);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /restauration complète/);

  const lignes = JSON.parse(readFileSync(fichier, 'utf8'));
  lignes['migration.appliquee'] += 1;
  const faux = join(dossier, 'faux.lignes.json');
  writeFileSync(faux, JSON.stringify(lignes));
  const ko = lancer('scripts/comparer-restauration.js', faux);
  assert.equal(ko.status, 1);
  assert.match(ko.stderr, /migration\.appliquee : \d+ sauvegardée\(s\), \d+ restaurée\(s\)/);
});

// Restauration dans une base existante (décision 0064) : la base recréée chez
// Render est migrée et amorcée par le service avant qu’on restaure, elle n’est
// jamais vide. scripts/restaurer.js remplace son contenu en une transaction.
test('restauration en place : une ligne ajoutée après la copie disparaît, tout le reste revient à l’identique', opts, async () => {
  const fichier = `${dump}.lignes.json`;
  // La base s’écarte de la copie : une migration fictive de plus.
  await avecProprietaire((c) => c.query(
    `INSERT INTO migration.appliquee (nom, empreinte) VALUES ('9999_ecart.sql', 'ecart')`));
  const ecart = lancer('scripts/comparer-restauration.js', fichier);
  assert.equal(ecart.status, 1);

  const r = lancer('scripts/restaurer.js', dump);
  if (r.status !== 0) {
    // Ne pas laisser l’écart aux tests suivants.
    await avecProprietaire((c) => c.query(`DELETE FROM migration.appliquee WHERE nom = '9999_ecart.sql'`));
  }
  assert.equal(r.status, 0, r.stderr);
  const ok = lancer('scripts/comparer-restauration.js', fichier);
  assert.equal(ok.status, 0, ok.stderr);

  // RLS toujours forcée, et tav_app garde ses droits.
  const { rows } = await avecProprietaire((c) => c.query(`
    SELECT count(*) FILTER (WHERE c.relrowsecurity AND NOT c.relforcerowsecurity)::int AS non_forcees,
           has_table_privilege('tav_app', 'public.commune', 'SELECT') AS lecture
      FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
     WHERE c.relkind = 'r' AND s.nspname = 'public'`));
  assert.deepEqual(rows[0], { non_forcees: 0, lecture: true });
});

test('restauration : une copie illisible est refusée et la base reste intacte', opts, () => {
  const coupe = join(dossier, 'coupe.dump');
  writeFileSync(coupe, readFileSync(dump).subarray(0, 4096));
  const r = lancer('scripts/restaurer.js', coupe);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /restauration refusée/);
  const ok = lancer('scripts/comparer-restauration.js', `${dump}.lignes.json`);
  assert.equal(ok.status, 0, ok.stderr);
});

test('sauvegarde vérifiée : notée malgré la RLS forcée, avec son nombre de lignes', opts, async () => {
  const fichier = join(dossier, 'notee.lignes.json');
  writeFileSync(fichier, JSON.stringify({ 'public.a': 40, 'public.b': 2 }));
  const r = lancer('scripts/noter-sauvegarde.js', fichier);
  assert.equal(r.status, 0, r.stderr);
  await avecProprietaire(async (c) => {
    await c.query(`SELECT set_config('app.role', 'super_admin', false)`);
    const { rows: [s] } = await c.query(`SELECT lignes::int AS lignes, le > now() - interval '1 minute' AS recente FROM sauvegarde ORDER BY le DESC LIMIT 1`);
    assert.deepEqual(s, { lignes: 42, recente: true });
  });
});
