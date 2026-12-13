// Sauvegarde de la base par son propriétaire (T21, décision 0059).
//
//   node scripts/sauvegarder.js <fichier.dump>      (DATABASE_MIGRATOR_URL)
//
// ⛔ `pg_dump` seul ne marche pas ici : la RLS est FORCÉE, le propriétaire y est
// soumis, et pg_dump (row_security=off) s’arrête sur la première table. Avec
// --enable-row-security, il ne copie que les lignes visibles du contexte de la
// connexion — sans contexte, AUCUNE : une sauvegarde qui réussit à vide.
// On sauvegarde donc dans le contexte super-admin, et on PROUVE que rien n’a
// manqué : dans la même image de la base (snapshot exporté), le propriétaire
// lève FORCE le temps de compter chaque table, puis annule (ROLLBACK). Les
// comptes partent avec la sauvegarde (<fichier>.lignes.json) et la
// restauration doit les retrouver à l’identique (comparer-restauration.js).
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { compterLignes } from './lignes.js';

const [fichier] = process.argv.slice(2);
const url = process.env.DATABASE_MIGRATOR_URL;
if (!fichier || !url) {
  console.error('usage : DATABASE_MIGRATOR_URL=… node scripts/sauvegarder.js <fichier.dump>');
  process.exit(2);
}

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  const { rows: [{ snapshot }] } = await client.query('SELECT pg_export_snapshot() AS snapshot');

  // 1. La copie, dans l’image exportée, en contexte super-admin.
  const code = await new Promise((ok, ko) => {
    const p = spawn('pg_dump', ['-Fc', '--enable-row-security', `--snapshot=${snapshot}`, '-f', fichier, url], {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, PGOPTIONS: '-c app.role=super_admin' },
    });
    p.on('error', ko);
    p.on('exit', ok);
  });
  if (code !== 0) throw new Error(`pg_dump a échoué (code ${code})`);

  // 2. Les comptes réels, dans la même image : FORCE levé puis annulé.
  const lignes = await compterLignes(client);
  await client.query('ROLLBACK');

  writeFileSync(`${fichier}.lignes.json`, `${JSON.stringify(lignes, null, 1)}\n`);
  const total = Object.values(lignes).reduce((a, b) => a + b, 0);
  console.log(`sauvegarde : ${fichier} — ${Object.keys(lignes).length} tables, ${total} lignes comptées`);
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(`sauvegarde : ${e.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
