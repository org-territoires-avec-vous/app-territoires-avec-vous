// Lanceur de migrations SQL numérotées (décision 0004).
//
// • Toujours avec le rôle propriétaire (DATABASE_MIGRATOR_URL), jamais avec tav_app.
// • Une migration = une transaction ; elle est enregistrée dans la même transaction.
// • Rejouable : une migration déjà appliquée est sautée.
// • Une migration appliquée dont le fichier a changé est refusée : on n’édite pas
//   l’histoire, on ajoute une migration.
// • Verrou consultatif : deux instances qui démarrent ensemble ne migrent pas deux fois.
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DOSSIER_MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), 'migrations');
const MOTIF = /^(\d{4})_[a-z0-9_]+\.sql$/;
const VERROU = 4_241_001; // identifiant arbitraire, propre au lanceur

export function listerMigrations(dossier = DOSSIER_MIGRATIONS) {
  const fichiers = readdirSync(dossier).filter((n) => n.endsWith('.sql')).sort();
  const vus = new Map();
  return fichiers.map((nom) => {
    const m = MOTIF.exec(nom);
    if (!m) throw new Error(`Nom de migration invalide : ${nom} (attendu : 0001_mot_cle.sql)`);
    if (vus.has(m[1])) throw new Error(`Numéro de migration en double : ${vus.get(m[1])} et ${nom}`);
    vus.set(m[1], nom);
    const sql = readFileSync(join(dossier, nom), 'utf8');
    if (!sql.trim()) throw new Error(`Migration vide : ${nom}`);
    return { nom, sql, empreinte: createHash('sha256').update(sql).digest('hex') };
  });
}

export async function appliquerMigrations(client, { dossier = DOSSIER_MIGRATIONS, journal = () => {} } = {}) {
  const migrations = listerMigrations(dossier);
  await client.query('SELECT pg_advisory_lock($1)', [VERROU]);
  try {
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS migration;
      CREATE TABLE IF NOT EXISTS migration.appliquee (
        nom          text PRIMARY KEY,
        empreinte    text NOT NULL,
        appliquee_le timestamptz NOT NULL DEFAULT now()
      )`);
    const { rows } = await client.query('SELECT nom, empreinte FROM migration.appliquee');
    const deja = new Map(rows.map((r) => [r.nom, r.empreinte]));

    const appliquees = [];
    for (const m of migrations) {
      if (deja.has(m.nom)) {
        if (deja.get(m.nom) !== m.empreinte) {
          throw new Error(`La migration ${m.nom} a été modifiée après application : ajouter une nouvelle migration.`);
        }
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(m.sql);
        await client.query('INSERT INTO migration.appliquee (nom, empreinte) VALUES ($1, $2)', [m.nom, m.empreinte]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Échec de la migration ${m.nom} : ${e.message}`, { cause: e });
      }
      journal(`appliquée : ${m.nom}`);
      appliquees.push(m.nom);
    }
    return appliquees;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [VERROU]);
  }
}

async function principal() {
  const url = process.env.DATABASE_MIGRATOR_URL;
  if (!url) {
    console.error('DATABASE_MIGRATOR_URL manquante : les migrations ne tournent qu’avec le rôle propriétaire.');
    process.exit(1);
  }
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const appliquees = await appliquerMigrations(client, { journal: (l) => console.log(l) });
    console.log(`${appliquees.length} migration(s) appliquée(s).`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  principal().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
