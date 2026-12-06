// Point d’entrée de l’image Docker (T21, décision 0032). Toute la configuration
// vient de l’environnement : changer d’hébergeur ne change que des variables.
//   1. MIGRER_AU_DEMARRAGE=1 : préparation de la base par le rôle propriétaire
//      (rôle tav_app, migrations, environnement, super-admin) ;
//   2. DATABASE_URL absente : déduite de DATABASE_MIGRATOR_URL et DATABASE_APP_PASSWORD ;
//   3. recette : amorçage (territoire fictif, adresses, admin du territoire) ;
//   4. le serveur.
import { preparerBase, urlApplicative } from '../db/preparer.js';

const env = process.env;
if (!env.DATABASE_URL && env.DATABASE_MIGRATOR_URL && env.DATABASE_APP_PASSWORD) {
  env.DATABASE_URL = urlApplicative(env.DATABASE_MIGRATOR_URL, env.DATABASE_APP_PASSWORD);
}
if (env.MIGRER_AU_DEMARRAGE === '1') {
  if (!env.DATABASE_MIGRATOR_URL) throw new Error('MIGRER_AU_DEMARRAGE=1 exige DATABASE_MIGRATOR_URL');
  await preparerBase({
    url: env.DATABASE_MIGRATOR_URL, motDePasseApp: env.DATABASE_APP_PASSWORD ?? '',
    environnement: env.APP_ENV, superAdmin: (env.SUPER_ADMIN_EMAIL ?? '').trim(),
  });
}
const { lireConfigRecette, amorcerRecette } = await import('../lib/recette.js');
const recette = lireConfigRecette(env);
if (recette) {
  const { creerPool } = await import('../db/contexte.js');
  const { recupererEpci } = await import('../lib/geo.js');
  const pool = creerPool();
  try {
    await amorcerRecette(pool, recette, { recupererEpci });
  } catch (e) {
    // Une source publique en panne n’empêche pas le service de démarrer : relancé au prochain démarrage.
    console.error(`recette : amorçage incomplet (${e.message})`);
  } finally {
    await pool.fermer();
  }
}
await import('../server.js');
