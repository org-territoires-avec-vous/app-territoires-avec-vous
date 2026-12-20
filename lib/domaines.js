// Domaine propre d’une commune (« app.meung-sur-loire.fr », décisions 0002 et 0080).
//
// Jusqu’ici, seules les adresses provisoires (hôte de la plateforme + chemin)
// pouvaient être créées, depuis la console du super-admin : rien ne posait
// l’adresse RÉELLE d’une commune, celle de ses QR codes. Le super-admin
// l’enregistre avec scripts/ajouter-domaine.js, une fois le CNAME en place.
//
// Une fois enregistré :
//   • l’adresse sert la commune à la racine (chemin « / ») ;
//   • /tls/autorise l’accepte (certificat à la demande, Caddy) ;
//   • les liens envoyés (notifications, e-mails, kit QR) la préfèrent à
//     l’adresse provisoire (ORDER BY type = 'propre') ;
//   • au démarrage suivant, la règle CORS du stockage l’inclut.

export const HOTE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

export class RefusDomaine extends Error {}

// q : exécuteur d’un withContext en rôle super_admin, avec l’utilisateur qui
// enregistre (la base exige que l’auteur du journal soit celui du contexte).
export async function ajouterDomainePropre(q, { hote, commune, hotePlateforme = null }) {
  const h = String(hote ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!HOTE.test(h)) throw new RefusDomaine(`hôte invalide : « ${hote} » (attendu : app.commune.fr, sans https:// ni chemin)`);
  if (hotePlateforme && h === hotePlateforme.toLowerCase()) throw new RefusDomaine('cet hôte est celui de la plateforme (PLATFORM_ADMIN_HOST)');
  const { rows: [c] } = await q.query('SELECT id, territoire_id, nom FROM commune WHERE slug = $1', [String(commune ?? '')]);
  if (!c) throw new RefusDomaine(`commune inconnue : « ${commune} » (son identifiant d’adresse, ex. meung-sur-loire)`);
  // Un hôte qui porte déjà des adresses provisoires (hôte + chemin) ou celle de
  // la plateforme n’est pas l’hôte d’UNE commune : le prendre ferait passer la
  // console ou d’autres communes derrière elle.
  const { rows: [partage] } = await q.query(`SELECT 1 FROM domaine WHERE hote = $1 AND (chemin <> '/' OR type <> 'propre')`, [h]);
  if (partage) throw new RefusDomaine(`${h} porte déjà des adresses provisoires ou celle de la plateforme : ce n’est pas l’hôte d’une seule commune`);
  const { rows: [deja] } = await q.query('SELECT commune_id FROM domaine WHERE hote = $1 AND chemin = $2', [h, '/']);
  if (deja) {
    if (deja.commune_id !== c.id) throw new RefusDomaine(`${h} sert déjà une autre commune`);
    return { cree: false, hote: h, commune: c.nom };
  }
  await q.query(
    `INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ($1, '/', $2, $3, 'propre')`,
    [h, c.territoire_id, c.id],
  );
  await q.query(
    `INSERT INTO journal_admin (territoire_id, commune_id, utilisateur_id, role, action, cible, detail)
     VALUES ($1, $2, app.utilisateur(), 'super_admin', 'commune.domaine_propre', $3, $4)`,
    [c.territoire_id, c.id, c.id, JSON.stringify({ hote: h })],
  );
  return { cree: true, hote: h, commune: c.nom };
}
