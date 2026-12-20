// Une base restaurée contient-elle TOUT ce que la sauvegarde a compté ?
// (T21, décision 0059)
//
//   DATABASE_MIGRATOR_URL=… node scripts/comparer-restauration.js <fichier.dump.lignes.json>
//
// Compte chaque table de la base restaurée comme sauvegarder.js l’a fait à la
// source (propriétaire, FORCE levé puis annulé) et exige l’égalité exacte.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { compterLignes } from './lignes.js';

const [fichier] = process.argv.slice(2);
const url = process.env.DATABASE_MIGRATOR_URL;
if (!fichier || !url) {
  console.error('usage : DATABASE_MIGRATOR_URL=… node scripts/comparer-restauration.js <fichier.lignes.json>');
  process.exit(2);
}
const attendu = JSON.parse(readFileSync(fichier, 'utf8'));
if (!Object.keys(attendu).length) throw new Error('comptes de la sauvegarde vides');

const client = new pg.Client({ connectionString: url });
await client.connect();
let lu;
try {
  await client.query('BEGIN');
  lu = await compterLignes(client);
} finally {
  await client.query('ROLLBACK').catch(() => {});
  await client.end();
}

const ecarts = [...new Set([...Object.keys(attendu), ...Object.keys(lu)])]
  .filter((t) => attendu[t] !== lu[t])
  .map((t) => `${t} : ${attendu[t] ?? 'absente'} sauvegardée(s), ${lu[t] ?? 'absente'} restaurée(s)`);
if (ecarts.length) {
  console.error(`restauration incomplète :\n  ${ecarts.join('\n  ')}`);
  process.exit(1);
}
const total = Object.values(lu).reduce((a, b) => a + b, 0);
console.log(`restauration complète : ${Object.keys(lu).length} tables, ${total} lignes, identiques à la sauvegarde`);
