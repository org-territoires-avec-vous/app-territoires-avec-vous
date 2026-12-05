// Routes de la console (T04). Chaque route est DÉCLARÉE dans ROUTES_ADMIN avec
// les rôles autorisés : tests/db/acces.test.js parcourt ce registre et vérifie,
// pour chacune, 401 sans session, 403 pour tout autre rôle, 404 pour une
// ressource d’une autre commune. Une route admin montée hors du registre n’est
// pas testée : ne jamais appeler router.get() directement ici.
import { Router } from 'express';
import { withContext } from '../db/contexte.js';
import { exigerRole, contexteAdmin, UUID } from '../lib/acces.js';

export const ROUTES_ADMIN = [
  {
    methode: 'get', chemin: '/api/admin/journal',
    roles: ['admin_commune', 'admin_territoire', 'super_admin'],
    traiter: (q) => q.query(
      `SELECT id, territoire_id, commune_id, utilisateur_id, role, action, intervention, cible, le
         FROM journal_admin ORDER BY le DESC LIMIT 100`,
    ).then((r) => ({ lignes: r.rows })),
  },
  {
    methode: 'get', chemin: '/api/admin/signalements/:id', ressource: 'signalement',
    roles: ['admin_commune', 'admin_territoire'],
    traiter: (q, req) => q.query(
      `SELECT id, commune_id, categorie_id, description, statut, cree_le FROM signalement WHERE id = $1`,
      [req.params.id],
    ).then((r) => r.rows[0] ?? null),
  },
  {
    methode: 'get', chemin: '/api/admin/territoires',
    roles: ['super_admin'],
    traiter: (q) => q.query('SELECT id, siren, nom, fictif FROM territoire ORDER BY nom')
      .then((r) => ({ lignes: r.rows })),
  },
];

export function routesAdmin(obtenirPool) {
  const router = Router();
  for (const r of ROUTES_ADMIN) {
    router[r.methode](r.chemin, exigerRole(...r.roles), async (req, res, next) => {
      try {
        if (req.params.id !== undefined && !UUID.test(req.params.id)) return res.status(404).json({ erreur: 'introuvable' });
        const corps = await withContext(obtenirPool(), contexteAdmin(req.admin), (q) => r.traiter(q, req));
        if (corps === null) return res.status(404).json({ erreur: 'introuvable' });
        res.json(corps);
      } catch (e) {
        next(e);
      }
    });
  }
  return router;
}
