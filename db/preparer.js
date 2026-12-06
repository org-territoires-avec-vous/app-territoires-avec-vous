// Préparation de la base au démarrage (T21, décision 0032), avec le rôle
// propriétaire (DATABASE_MIGRATOR_URL), jamais avec tav_app :
//   1. rôle applicatif tav_app (créé s’il manque, avec DATABASE_APP_PASSWORD) ;
//   2. migrations ;
//   3. environnement (recette, production, developpement) écrit en base ; en
//      recette, refus de démarrer si la base contient une donnée non fictive ;
//   4. super-admin de la plateforme (SUPER_ADMIN_EMAIL), s’il est donné.
// Tout est rejouable : un redémarrage ne change rien de ce qui est en place.
import pg from 'pg';
import { appliquerMigrations } from './migrate.js';

export const ENVIRONNEMENTS = ['developpement', 'recette', 'production'];
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]+$/;

// L’adresse du rôle applicatif, déduite de celle du propriétaire : même hôte,
// même base, utilisateur tav_app. Un seul secret à saisir chez l’hébergeur.
export function urlApplicative(urlProprietaire, motDePasse) {
  const u = new URL(urlProprietaire);
  u.username = 'tav_app';
  u.password = encodeURIComponent(motDePasse);
  return u.toString();
}

export async function preparerBase({ url, motDePasseApp = '', environnement, superAdmin = '', journal = console.log }) {
  if (!ENVIRONNEMENTS.includes(environnement)) throw new Error(`APP_ENV : ${ENVIRONNEMENTS.join(', ')} attendu`);
  if (superAdmin && !EMAIL.test(superAdmin)) throw new Error('SUPER_ADMIN_EMAIL invalide');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows: [r] } = await client.query(`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tav_app') AS existe`);
    if (!r.existe) {
      if (!motDePasseApp) throw new Error('rôle tav_app absent et DATABASE_APP_PASSWORD vide');
      // Le propriétaire doit pouvoir créer un rôle (CREATEROLE) ; sinon, créer
      // les rôles à la main avec scripts/ci-roles.sql (docs/deploiement.md).
      await client.query(`SELECT format('CREATE ROLE tav_app LOGIN NOBYPASSRLS PASSWORD %L', $1::text) AS sql`, [motDePasseApp])
        .then(({ rows: [x] }) => client.query(x.sql));
      journal('rôle tav_app créé');
    }
    const appliquees = await appliquerMigrations(client, { journal });
    journal(`${appliquees.length} migration(s) appliquée(s).`);

    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.role', 'super_admin', true)`);
    if (environnement === 'recette') {
      const { rows: [n] } = await client.query(
        `SELECT (SELECT count(*) FROM territoire WHERE NOT fictif) + (SELECT count(*) FROM commune WHERE NOT fictive) AS reels`,
      );
      if (Number(n.reels) > 0) throw new Error(`recette : ${n.reels} territoire(s) ou commune(s) non fictifs en base, démarrage refusé`);
    }
    await client.query(
      `INSERT INTO plateforme_environnement (nom) VALUES ($1) ON CONFLICT (id) DO UPDATE SET nom = EXCLUDED.nom, maj_le = now()`, [environnement],
    );
    if (superAdmin) {
      const { rows: [u] } = await client.query(
        `INSERT INTO utilisateur (email, nom) VALUES ($1, 'Super-admin') ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`,
        [superAdmin.toLowerCase()],
      );
      await client.query(`INSERT INTO role_attribution (utilisateur_id, role) VALUES ($1, 'super_admin') ON CONFLICT DO NOTHING`, [u.id]);
    }
    await client.query('COMMIT');
    journal(`environnement : ${environnement}`);
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}
