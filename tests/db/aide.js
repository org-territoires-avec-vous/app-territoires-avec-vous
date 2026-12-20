// Connexions des tests contre la base (CI : conteneur postgres:16).
//
// • DATABASE_MIGRATOR_URL : rôle propriétaire, pour les migrations seulement.
// • DATABASE_URL          : rôle applicatif tav_app, pour tout le reste — les
//   tests de cloisonnement ne tournent JAMAIS avec le propriétaire (T02).
// Sans ces variables, les tests sont sautés : `npm test` ne dépend d’aucun service.
// En CI, EXIGER_BASE=1 : une URL oubliée ferait sauter les tests, donc les verdirait
// sans rien mesurer.
import pg from 'pg';

export function urlBase(nom) {
  const url = process.env[nom];
  if (!url && process.env.EXIGER_BASE === '1') {
    throw new Error(`EXIGER_BASE=1 mais ${nom} absente.`);
  }
  return url;
}

// Limites de débit (décision 0078) : le compteur est en base, donc partagé par
// tous les fichiers de test (mêmes communes fictives, même 127.0.0.1). Chaque
// fichier repart de zéro, comme lorsqu’il était en mémoire de son serveur.
// Table absente (base pas encore migrée) : rien à vider.
if (process.env.DATABASE_MIGRATOR_URL) {
  const c = new pg.Client({ connectionString: process.env.DATABASE_MIGRATOR_URL });
  try {
    await c.connect();
    await c.query('DELETE FROM limite_debit');
  } catch (e) {
    if (e.code !== '42P01') throw e;
  } finally {
    await c.end().catch(() => {});
  }
}

export async function connecter(url) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

// Contexte de sécurité (décision 0003) posé pour la transaction en cours.
// Un champ absent vaut « non posé » : chaîne vide, que app.*() lit comme NULL.
export async function poserContexte(client, { role = '', territoire = '', commune = '', utilisateur = '' } = {}) {
  await client.query(
    `SELECT set_config('app.role', $1, true), set_config('app.territoire_id', $2, true),
            set_config('app.commune_id', $3, true), set_config('app.utilisateur_id', $4, true)`,
    [role ?? '', territoire ?? '', commune ?? '', utilisateur ?? ''],
  );
}

// Exécute fn dans un point de sauvegarde, toujours annulé : une erreur attendue
// (refus RLS) n’interrompt pas la transaction, et rien ne persiste d’un essai à l’autre.
export async function essai(client, fn) {
  await client.query('SAVEPOINT essai');
  try {
    return await fn();
  } finally {
    await client.query('ROLLBACK TO SAVEPOINT essai');
  }
}
