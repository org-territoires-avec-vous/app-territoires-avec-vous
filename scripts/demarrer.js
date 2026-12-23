// Point d’entrée de l’image Docker (T21, décision 0032). Toute la configuration
// vient de l’environnement : changer d’hébergeur ne change que des variables.
//   1. MIGRER_AU_DEMARRAGE=1 : préparation de la base par le rôle propriétaire
//      (rôle tav_app, migrations, environnement, super-admin) ;
//   2. DATABASE_URL absente : déduite de DATABASE_MIGRATOR_URL et DATABASE_APP_PASSWORD ;
//   3. recette : amorçage (territoire fictif, adresses, admin du territoire, déchetteries) ;
//   4. stockage : règle CORS du bucket (envoi des fichiers depuis le navigateur),
//      pour l’adresse de la plateforme et chaque domaine propre en base ;
//   5. le serveur.
// En production, une configuration incomplète refuse de démarrer (décision 0081).
import { preparerBase, urlApplicative } from '../db/preparer.js';
import { verifierConfigProduction } from '../lib/config-production.js';

const env = process.env;
const { erreurs, avertissements } = verifierConfigProduction(env);
for (const a of avertissements) console.warn(`configuration : ${a}`);
if (erreurs.length) {
  console.error(`production : configuration incomplète, démarrage refusé\n  ${erreurs.join('\n  ')}`);
  process.exit(1);
}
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
  const { creerSourceDechetteries } = await import('../lib/publidata.js');
  const pool = creerPool();
  try {
    await amorcerRecette(pool, recette, { recupererEpci, sourceDechetteries: creerSourceDechetteries() });
  } catch (e) {
    // Une source publique en panne n’empêche pas le service de démarrer : relancé au prochain démarrage.
    console.error(`recette : amorçage incomplet (${e.message})`);
  }
  // Photos des actualités de démonstration (lib/demo.js) : envoyées par le
  // service, seul détenteur des clés du stockage. Un échec ne bloque rien.
  const { configS3: c3, creerStockage: cs } = await import('../lib/s3.js');
  if (c3(env)) {
    const { withContext } = await import('../db/contexte.js');
    const { attacherPhotosDemo } = await import('../lib/demo.js');
    try {
      const n = await withContext(pool, { role: 'super_admin' }, (q) => attacherPhotosDemo(q, cs(c3(env))));
      if (n) console.log(`recette : ${n} photo(s) de démonstration rattachée(s)`);
    } catch (e) {
      console.error(`recette : photos de démonstration non rattachées (${e.message})`);
    }
    // Logos relevés sur les sites des mairies (décision 0086).
    const { installerLogosRecette } = await import('../lib/logos-recette.js');
    try {
      const poses = await withContext(pool, { role: 'super_admin' }, (q) => installerLogosRecette(q, cs(c3(env))));
      if (poses.length) console.log(`recette : logo installé pour ${poses.join(', ')}`);
    } catch (e) {
      console.error(`recette : logos non installés (${e.message})`);
    }
  }
  await pool.fermer();
}
// 4. Stockage : règle CORS du bucket posée par l’application (sans elle, le
// navigateur refuse l’envoi des fichiers). Un échec n’empêche pas de démarrer.
const { configS3, creerStockage, originesCors } = await import('../lib/s3.js');
const s3 = configS3(env);
// Domaines propres des communes (app.commune.fr) : sans eux dans la règle, le
// navigateur refuse l’envoi d’une photo depuis l’adresse réelle des habitants.
let propres = [];
if (s3 && env.DATABASE_URL) {
  const { creerPool, withContext } = await import('../db/contexte.js');
  const pool = creerPool();
  try {
    propres = await withContext(pool, { role: 'super_admin' }, (q) => q.query("SELECT DISTINCT hote FROM domaine WHERE type = 'propre'").then((r) => r.rows.map((x) => x.hote)));
  } catch (e) {
    console.error(`stockage : domaines propres non lus (${e.message})`);
  } finally {
    await pool.fermer();
  }
}
const origines = originesCors({ ...env, S3_CORS_ORIGINES: [env.S3_CORS_ORIGINES, ...propres].filter(Boolean).join(',') });
if (s3 && origines.length) {
  try {
    await creerStockage(s3).configurerCors(origines);
    console.log(`stockage : règle CORS posée pour ${origines.join(', ')}`);
  } catch (e) {
    console.error(`stockage : règle CORS non posée (${e.message})`);
  }
}
await import('../server.js');
