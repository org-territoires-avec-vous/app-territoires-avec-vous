// Services intercommunaux, côté intercommunalité (T26, décision 0057).
// Routes déclarées dans le registre ROUTES_ADMIN (testées par rôle).
import { withContext } from '../db/contexte.js';
import { journaliser } from '../lib/intervention.js';
import { STATUTS, ecrireService, lireService, synchroniserFaq } from '../lib/services.js';

const contexteTerritoire = (a) => ({ role: a.role, territoire: a.territoire_id ?? '', utilisateur: a.utilisateur_id });

const lireServices = (q) => q.query(
  `SELECT s.id, s.nom, s.categorie, s.description, s.telephone, s.email, s.site, s.horaires, s.horaires_maj_le, s.statut, s.maj_le,
          coalesce((SELECT jsonb_agg(jsonb_build_object('libelle', l.libelle, 'itinerant', l.itinerant,
                      'latitude', l.latitude::float8, 'longitude', l.longitude::float8) ORDER BY l.ordre)
                      FROM service_lieu l WHERE l.service_id = s.id), '[]'::jsonb) AS lieux,
          coalesce((SELECT array_agg(c.commune_id) FROM service_cible c WHERE c.service_id = s.id), '{}') AS communes
     FROM service_territoire s ORDER BY (s.statut = 'archivee'), s.categorie, s.nom`,
).then((r) => ({ services: r.rows }));

export const ROUTES_SERVICES = [
  {
    methode: 'get', chemin: '/api/admin/territoire/services',
    roles: ['admin_territoire'],
    traiter: lireServices,
  },
  {
    methode: 'post', chemin: '/api/admin/territoire/services',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      const s = lireService(req.body);
      if (s.erreur) return { statut: 400, corps: { erreur: s.erreur } };
      return withContext(pool, contexteTerritoire(req.admin), async (q) => {
        const r = await ecrireService(q, req.admin, null, s.donnees);
        if (r.erreur) return { statut: 400, corps: { erreur: r.erreur } };
        await journaliser(q, req.admin, null, { action: 'service.creer', cible: r.id, detail: { statut: s.donnees.statut } });
        return { statut: 201, corps: { id: r.id } };
      });
    },
  },
  {
    methode: 'put', chemin: '/api/admin/territoire/services/:id', ressource: 'service_territoire',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => withContext(pool, contexteTerritoire(req.admin), async (q) => {
      const { rowCount } = await q.query('SELECT 1 FROM service_territoire WHERE id = $1', [req.params.id]);
      if (!rowCount) return { statut: 404, corps: { erreur: 'introuvable' } };
      const s = lireService(req.body);
      if (s.erreur) return { statut: 400, corps: { erreur: s.erreur } };
      const r = await ecrireService(q, req.admin, req.params.id, s.donnees);
      if (r.erreur) return { statut: 400, corps: { erreur: r.erreur } };
      await journaliser(q, req.admin, null, { action: 'service.modifier', cible: r.id, detail: { statut: s.donnees.statut } });
      return { statut: 200, corps: { id: r.id } };
    }),
  },
  {
    // Publier, repasser en brouillon ou archiver sans ressaisir la fiche.
    methode: 'post', chemin: '/api/admin/territoire/services/:id/statut', ressource: 'service_territoire',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => withContext(pool, contexteTerritoire(req.admin), async (q) => {
      const { rowCount } = await q.query('SELECT 1 FROM service_territoire WHERE id = $1', [req.params.id]);
      if (!rowCount) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (!STATUTS.includes(req.body.statut)) return { statut: 400, corps: { erreur: `statut : ${STATUTS.join(', ')}` } };
      await q.query('UPDATE service_territoire SET statut = $2, maj_le = now() WHERE id = $1', [req.params.id, req.body.statut]);
      await synchroniserFaq(q, req.admin.territoire_id, req.params.id);
      await journaliser(q, req.admin, null, { action: 'service.statut', cible: req.params.id, detail: { statut: req.body.statut } });
      return { statut: 200, corps: { statut: req.body.statut } };
    }),
  },
];
