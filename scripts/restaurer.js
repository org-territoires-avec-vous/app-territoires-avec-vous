// Restauration d’une copie dans une base EXISTANTE (T21, décision 0064).
//
//   DATABASE_MIGRATOR_URL=… node scripts/restaurer.js <fichier.dump>
//
// Cas d’usage : la base gratuite de Render a expiré et a été recréée. Render
// rattache la nouvelle base au service, qui la migre et l’amorce aussitôt :
// au moment de restaurer, elle n’est donc JAMAIS vide. On remplace son contenu
// par celui de la copie, en UNE transaction : tout ce que possède le
// propriétaire est supprimé (DROP OWNED), puis la copie est rejouée. Si une
// seule instruction échoue, rien n’a changé — jamais de base à moitié restaurée.
//
// Refus : rôle tav_app absent (les droits de la copie ne pourraient pas être
// rendus : démarrer le service une fois), base de production.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

const [fichier] = process.argv.slice(2);
const url = process.env.DATABASE_MIGRATOR_URL;
if (!fichier || !url) {
  console.error('usage : DATABASE_MIGRATOR_URL=… node scripts/restaurer.js <fichier.dump>');
  process.exit(2);
}

function arreter(message) {
  console.error(`restauration refusée : ${message}`);
  process.exit(1);
}

// Client de la version du SERVEUR : la copie est convertie en SQL par
// pg_restore, qui écrit le SQL de SA version. Un pg_restore 17 face à un
// serveur 16 émet « SET transaction_timeout », que le serveur refuse (vu en CI,
// où le client par défaut est le 17).
let pgRestore = 'pg_restore';
let psql = 'psql';
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const { rows: [r] } = await client.query(`
    SELECT current_setting('server_version_num')::int / 10000 AS majeure,
           EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tav_app') AS app,
           to_regprocedure('app.environnement()') IS NOT NULL AS env`);
  const bin = `/usr/lib/postgresql/${r.majeure}/bin`;
  if (existsSync(`${bin}/pg_restore`)) { pgRestore = `${bin}/pg_restore`; psql = `${bin}/psql`; }
  const version = spawnSync(pgRestore, ['--version'], { encoding: 'utf8' }).stdout ?? '';
  const versionClient = Number(version.match(/ (\d+)\./)?.[1]);
  if (!(versionClient <= r.majeure)) {
    arreter(`pg_restore ${versionClient || '?'} plus récent que le serveur ${r.majeure} : mettre le client ${r.majeure} en tête du PATH`);
  }
  if (!r.app) arreter('rôle tav_app absent ; démarrer le service une fois (il le crée), puis relancer');
  if (r.env) {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.role', 'super_admin', true)`);
    const { rows: [e] } = await client.query('SELECT app.environnement() AS env');
    await client.query('ROLLBACK');
    if (e.env === 'production') arreter('la base cible est une base de production');
  }
} finally {
  await client.end();
}

const dossier = mkdtempSync(join(tmpdir(), 'tav-restauration-'));
try {
  const sql = join(dossier, 'restaure.sql');
  // Le propriétaire est celui de la connexion (pas de SET ROLE) ; les droits de tav_app sont rendus.
  const liste = spawnSync(pgRestore, ['--no-owner', '-f', sql, fichier], { stdio: 'inherit' });
  if (liste.status !== 0) arreter(`copie illisible (pg_restore, code ${liste.status})`);

  // DROP OWNED vide public (qui appartient à pg_database_owner). Si le
  // propriétaire possédait public lui-même, le schéma disparaît : on le recrée
  // avec l’accès par défaut de PostgreSQL (USAGE à tous), que la copie ne porte
  // pas — sans lui, tav_app ne voit plus aucune table.
  const r = spawnSync(psql, [
    '-X', '-q', '--single-transaction', '-v', 'ON_ERROR_STOP=1',
    '-c', 'SET client_min_messages = warning',
    '-c', 'DROP OWNED BY CURRENT_USER',
    '-c', `DO $$ BEGIN IF to_regnamespace('public') IS NULL THEN CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO PUBLIC; END IF; END $$`,
    '-f', sql,
    url,
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (r.status !== 0) arreter(`échec pendant la restauration (psql, code ${r.status}) : transaction annulée, la base est inchangée`);
  console.log(`restauration : ${fichier} rejoué dans la base cible (une transaction)`);
} finally {
  rmSync(dossier, { recursive: true, force: true });
}
