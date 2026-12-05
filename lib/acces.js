// Contrôle d’accès des routes (T04).
//
// L’identité de l’admin vient d’un « authentificateur » injecté dans l’app :
// la session par lien e-mail arrive avec T07 ; d’ici là, aucun authentificateur
// = personne n’est admin (401 partout). Le rôle autorise ou non la ROUTE (403) ;
// la RESSOURCE, elle, est filtrée par la base (RLS) : une ligne d’une autre
// commune est invisible, la route répond donc 404 — jamais 403, qui confirmerait
// qu’elle existe.
export const ROLES_ADMIN = ['admin_commune', 'admin_territoire', 'super_admin'];

export function identifier(authentifier) {
  return async (req, _res, next) => {
    try {
      req.admin = (await authentifier(req)) ?? null;
      next();
    } catch (e) {
      next(e);
    }
  };
}

export function exigerRole(...roles) {
  for (const r of roles) if (!ROLES_ADMIN.includes(r)) throw new TypeError(`Rôle inconnu : ${r}`);
  return (req, res, next) => {
    if (!req.admin) return res.status(401).json({ erreur: 'connexion requise' });
    if (!roles.includes(req.admin.role)) return res.status(403).json({ erreur: 'accès refusé' });
    next();
  };
}

// Contexte RLS d’un admin : sa portée vient de son attribution de rôle.
export function contexteAdmin(admin) {
  return {
    role: admin.role,
    territoire: admin.territoire_id ?? '',
    commune: admin.role === 'admin_commune' ? admin.commune_id : '',
    utilisateur: admin.utilisateur_id,
  };
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
