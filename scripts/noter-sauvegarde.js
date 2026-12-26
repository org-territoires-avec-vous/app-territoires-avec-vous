// Note en base une sauvegarde VÉRIFIÉE (décision 0092), pour l’onglet Supervision.
//
//   DATABASE_MIGRATOR_URL=… node scripts/noter-sauvegarde.js <fichier.dump.lignes.json>
//
// À lancer en dernier : une copie qui n’a pas été restaurée et comptée ne se note pas.
import { readFileSync } from 'node:fs';
import pg from 'pg';

const [fichier] = process.argv.slice(2);
const url = process.env.DATABASE_MIGRATOR_URL;
if (!fichier || !url) {
  console.error('usage : DATABASE_MIGRATOR_URL=… node scripts/noter-sauvegarde.js <fichier.dump.lignes.json>');
  process.exit(2);
}
const lignes = Object.values(JSON.parse(readFileSync(fichier, 'utf8'))).reduce((a, b) => a + b, 0);

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query('BEGIN');
  await client.query(`SELECT set_config('app.role', 'super_admin', true)`); // RLS forcée, propriétaire compris
  await client.query('INSERT INTO sauvegarde (lignes) VALUES ($1)', [lignes]);
  await client.query('COMMIT');
  console.log(`sauvegarde notée : ${lignes} lignes`);
} finally {
  await client.end();
}
