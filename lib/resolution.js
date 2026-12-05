// Résolution de la commune par l’adresse (décisions 0002 et 0015, T05).
//
// (Host, début du chemin) → table domaine, par app.resoudre_domaine (le préfixe
// le plus long l’emporte). Cache mémoire 60 s (docs/architecture.md §2), y
// compris des adresses inconnues, pour qu’un balayage ne martèle pas la base.
import { avantContexte } from '../db/contexte.js';

const DUREE_CACHE_MS = 60_000;

// Statuts servis à l’habitant : la commune en cours d’arrivée est consultable
// (recette, aperçu des admins) ; importée (jamais activée) ou suspendue : 404.
export const STATUTS_SERVIS = new Set(['active', 'en_arrivee']);

export function creerResolveur(obtenirPool, { maintenant = () => Date.now() } = {}) {
  const cache = new Map();
  async function resoudre(hote, chemin) {
    const cle = `${hote}\n${chemin}`;
    const c = cache.get(cle);
    if (c && c.expire > maintenant()) return c.valeur;
    const valeur = await avantContexte(obtenirPool(), (q) => q.query(
      'SELECT territoire_id, commune_id, statut, chemin FROM app.resoudre_domaine($1, $2)',
      [hote, chemin],
    ).then((r) => r.rows[0] ?? null));
    if (cache.size > 10_000) cache.clear();
    cache.set(cle, { valeur, expire: maintenant() + DUREE_CACHE_MS });
    return valeur;
  }
  resoudre.vider = () => cache.clear();
  return resoudre;
}
