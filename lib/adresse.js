// L’adresse de la requête (décisions 0002 et 0015, T05/T07).
//
// Toute requête (hors /sante et /tls) est rattachée à une adresse :
//   • l’adresse de la plateforme (PLATFORM_ADMIN_HOST) : console du super-admin ;
//   • l’adresse d’une commune : hôte + chemin (« app.beaugency.fr/ »,
//     « recette.exemple/rozieres-en-beauce/ »).
// Le chemin de la commune est ensuite RETIRÉ de req.url : les routes s’écrivent
// relativement (« /api/admin/… », « /connexion »), et valent sous chaque adresse.
// req.adresse = { cle, base, plateforme, territoire_id, commune_id, statut }.
import { STATUTS_SERVIS } from './resolution.js';
import { introuvable } from '../routes/commune.js';

export function resoudreAdresse(resoudre, { hotePlateforme = null } = {}) {
  return async (req, res, next) => {
    try {
      const hote = req.hostname?.toLowerCase();
      if (!hote) return introuvable(res);
      const r = await resoudre(hote, req.path);
      // L’adresse de la plateforme peut aussi porter des communes dans le chemin
      // (recette : un seul hôte, décision 0032) ; la racine et tout chemin qui
      // n’est pas celui d’une commune servie restent la console du super-admin.
      // Les sessions restent distinctes : chacune est liée à son adresse (cle).
      const communeIci = r?.commune_id && r.chemin !== '/' && STATUTS_SERVIS.has(r.statut);
      if (hotePlateforme && hote === hotePlateforme.toLowerCase() && !communeIci) {
        req.adresse = { cle: `${hote}/`, base: '/', plateforme: true, territoire_id: null, commune_id: null, statut: null };
        return next();
      }
      if (!r || !r.commune_id || !STATUTS_SERVIS.has(r.statut)) {
        // « /commune-a » sans barre finale : rediriger vers l’adresse de la commune.
        if ((req.method === 'GET' || req.method === 'HEAD') && !req.path.endsWith('/')) {
          const r2 = await resoudre(hote, `${req.path}/`);
          if (r2?.chemin === `${req.path}/` && r2.commune_id && STATUTS_SERVIS.has(r2.statut)) return res.redirect(301, r2.chemin);
        }
        return introuvable(res);
      }
      req.adresse = {
        cle: `${hote}${r.chemin}`, base: r.chemin, plateforme: false,
        territoire_id: r.territoire_id, commune_id: r.commune_id, statut: r.statut,
      };
      req.url = req.url.slice(r.chemin.length - 1); // « /commune-a/x?y » → « /x?y »
      next();
    } catch (e) {
      next(e);
    }
  };
}
