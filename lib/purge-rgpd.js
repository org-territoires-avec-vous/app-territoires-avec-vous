// Purges RGPD (décision 0082, docs/rgpd/README.md §2) : la base efface les
// lignes échues (app.purger_rgpd), puis on efface du stockage les photos et
// captures qu’elles portaient. Un objet non effacé est signalé, pas retenté :
// sa ligne n’existe plus, il n’est donc plus servi à personne.
import { avantContexte } from '../db/contexte.js';

export async function purgerRgpd(pool, { stockage = null } = {}) {
  const { rows: [{ r }] } = await avantContexte(pool, (q) => q.query('SELECT app.purger_rgpd() AS r'));
  const { cles, ...compteurs } = r;
  let objets = 0;
  for (const cle of cles ?? []) {
    if (!stockage) break;
    try { await stockage.supprimer(cle); objets += 1; } catch (e) { console.error(`purge RGPD : objet non effacé du stockage (${e.message})`); }
  }
  return { ...compteurs, objets, objets_restants: (cles?.length ?? 0) - objets };
}
