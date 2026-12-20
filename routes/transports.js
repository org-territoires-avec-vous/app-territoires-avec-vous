// Bus et trains, côté mairie (T30, décision 0062) : les arrêts sont choisis
// AUTOMATIQUEMENT (car à 2 km au plus de la mairie, les deux gares les mieux
// desservies à 10 km au plus) ; la mairie affine en affichant ou masquant un
// arrêt, ou revient au choix automatique. Elle ne saisit aucun horaire : ils
// viennent des sources publiques. Routes déclarées dans ROUTES_ADMIN.
import { withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';

const ID_SOURCE = /^[a-z0-9-]{2,30}$/;

export async function lireArrets(q) {
  const { rows } = await q.query('SELECT * FROM app.transports_arrets()');
  return rows.map((a) => ({ ...a, distance_km: a.distance_km === null ? null : Number(a.distance_km) }));
}
export async function lireSources(q) {
  const { rows } = await q.query('SELECT * FROM app.transports_sources()');
  return rows;
}

export const ROUTES_TRANSPORTS = [
  {
    methode: 'get', chemin: '/api/admin/transports',
    roles: ['admin_commune'],
    traiter: async (q) => ({ sources: await lireSources(q), arrets: await lireArrets(q) }),
  },
  {
    // affiche : true (afficher), false (masquer), null (revenir au choix automatique).
    methode: 'put', chemin: '/api/admin/transports/arret',
    roles: ['admin_commune'],
    executer: (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const { source, id, affiche } = req.body ?? {};
      if (typeof source !== 'string' || !ID_SOURCE.test(source) || typeof id !== 'string' || !id || id.length > 200) return { statut: 400, corps: { erreur: 'arrêt invalide' } };
      if (affiche !== true && affiche !== false && affiche !== null) return { statut: 400, corps: { erreur: 'affiche : vrai, faux ou nul' } };
      // Seul un arrêt proposé à la commune peut être choisi.
      const arrets = await lireArrets(q);
      if (!arrets.some((a) => a.source === source && a.id === id)) return { statut: 400, corps: { erreur: 'arrêt inconnu ou trop loin de la mairie' } };
      if (affiche === null) {
        await q.query('DELETE FROM transport_choix WHERE commune_id = $1 AND source = $2 AND arret_id = $3', [req.admin.commune_id, source, id]);
      } else {
        await q.query(
          `INSERT INTO transport_choix (territoire_id, commune_id, source, arret_id, affiche, auteur_id) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (commune_id, source, arret_id) DO UPDATE SET affiche = excluded.affiche, auteur_id = excluded.auteur_id, maj_le = now()`,
          [req.admin.territoire_id, req.admin.commune_id, source, id, affiche, req.admin.utilisateur_id],
        );
      }
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'transports.arret', detail: { source, id, affiche } });
      return { statut: 200, corps: { arrets: await lireArrets(q) } };
    }),
  },
];
