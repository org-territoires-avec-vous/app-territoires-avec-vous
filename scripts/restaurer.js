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
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

// Version du serveur : la copie est convertie en SQL par pg_restore, qui écrit
// le SQL de SA version, sans connaître le serveur. Un client 17 ou plus émet
// « SET transaction_timeout », qu’un serveur 16 refuse (vu en CI : client 18).
let majeure;
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const { rows: [r] } = await client.query(`
    SELECT current_setting('server_version_num')::int / 10000 AS majeure,
           EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tav_app') AS app,
           to_regprocedure('app.environnement()') IS NOT NULL AS env`);
  majeure = r.majeure;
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
  // Sommaire de la copie, sans les « DEFAULT ACL » : privilèges par défaut que
  // l’hébergeur pose pour SES rôles (Render : ALTER DEFAULT PRIVILEGES FOR ROLE
  // de son administrateur). Le propriétaire n’a pas le droit de les recréer
  // (« permission denied to change default privileges ») ; aucune migration
  // n’en pose, ce ne sont pas des données de l’application.
  const sommaire = spawnSync('pg_restore', ['-l', fichier], { encoding: 'utf8' });
  if (sommaire.status !== 0) arreter(`copie illisible (pg_restore, code ${sommaire.status}) ${sommaire.stderr}`);
  const listeToc = join(dossier, 'sommaire.txt');
  writeFileSync(listeToc, sommaire.stdout.split('\n').filter((l) => !/ DEFAULT ACL /.test(l)).join('\n'));
  // Le propriétaire est celui de la connexion (pas de SET ROLE) ; les droits de tav_app sont rendus.
  const liste = spawnSync('pg_restore', ['--no-owner', '-L', listeToc, '-f', sql, fichier], { stdio: 'inherit' });
  if (liste.status !== 0) arreter(`copie illisible (pg_restore, code ${liste.status})`);
  if (majeure < 17) {
    const lignes = readFileSync(sql, 'utf8').split('\n');
    writeFileSync(sql, lignes.filter((l) => !l.startsWith('SET transaction_timeout ')).join('\n'));
  }

  // DROP OWNED vide public (qui appartient à pg_database_owner). Si le
  // propriétaire possédait public lui-même, le schéma disparaît : on le recrée
  // avec l’accès par défaut de PostgreSQL (USAGE à tous), que la copie ne porte
  // pas — sans lui, tav_app ne voit plus aucune table.
  const r = spawnSync('psql', [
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
