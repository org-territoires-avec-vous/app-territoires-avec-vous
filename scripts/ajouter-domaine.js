// Enregistre le domaine propre d’une commune (décision 0080) :
//   DATABASE_URL=… node scripts/ajouter-domaine.js <hôte> <commune> <e-mail du super-admin>
//   ex. node scripts/ajouter-domaine.js app.meung-sur-loire.fr meung-sur-loire moi@exemple.fr
// <commune> : l’identifiant d’adresse de la commune (son « slug »).
// À faire APRÈS le CNAME de la commune vers le service (docs/deploiement.md),
// puis redémarrer le service : la règle CORS du stockage inclut le domaine.
import { creerPool, withContext } from '../db/contexte.js';
import { ajouterDomainePropre, RefusDomaine } from '../lib/domaines.js';

const [hote, commune, email] = process.argv.slice(2);
if (!hote || !commune || !email) {
  console.error('usage : node scripts/ajouter-domaine.js <hôte> <commune> <e-mail du super-admin>');
  process.exit(2);
}
// Sans l’hôte de la plateforme, rien n’empêcherait de le donner à une commune
// (constaté à la répétition de production du 20 décembre 2026).
if (!process.env.PLATFORM_ADMIN_HOST) {
  console.error('PLATFORM_ADMIN_HOST manquante : la même valeur que celle du service');
  process.exit(2);
}
const pool = creerPool();
try {
  const u = await withContext(pool, { role: 'super_admin' }, (q) => q.query(
    `SELECT u.id FROM utilisateur u JOIN role_attribution r ON r.utilisateur_id = u.id AND r.role = 'super_admin' WHERE u.email = $1`,
    [email.trim().toLowerCase()],
  ).then((x) => x.rows[0]));
  if (!u) throw new RefusDomaine(`${email} n’est pas super-admin de cette installation`);
  // L’auteur du journal est l’utilisateur du contexte (exigé par la base).
  const r = await withContext(pool, { role: 'super_admin', utilisateur: u.id }, (q) => ajouterDomainePropre(q, { hote, commune, hotePlateforme: process.env.PLATFORM_ADMIN_HOST }));
  console.log(r.cree ? `${r.hote} sert désormais ${r.commune}.` : `${r.hote} servait déjà ${r.commune} : rien à faire.`);
  console.log('Redémarrer le service pour que l’envoi des photos soit autorisé depuis cette adresse.');
} catch (e) {
  console.error(e instanceof RefusDomaine ? `refusé : ${e.message}` : e);
  process.exitCode = 1;
} finally {
  await pool.fermer();
}
