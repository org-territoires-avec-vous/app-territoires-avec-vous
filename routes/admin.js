// Routes de la console (T04). Chaque route est DÉCLARÉE dans ROUTES_ADMIN avec
// les rôles autorisés : tests/db/acces.test.js parcourt ce registre et vérifie,
// pour chacune, 401 sans session, 403 pour tout autre rôle, 404 pour une
// ressource d’une autre commune. Une route admin montée hors du registre n’est
// pas testée : ne jamais appeler router.get() directement ici.
import { Router } from 'express';
import { withContext } from '../db/contexte.js';
import { exigerRole, contexteAdmin, UUID } from '../lib/acces.js';
import { importerEpci } from '../lib/referentiel.js';
import { SIREN } from '../lib/geo.js';
import { ROUTES_TERRITOIRE } from './territoire.js';
import { journaliser } from '../lib/intervention.js';
import { presenterFiche, validerChamps, CHAMPS } from '../lib/preremplissage.js';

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
    traiter: async (q, req) => {
      const { rows: [s] } = await q.query(
        `SELECT id, commune_id, categorie_id, description, statut, cree_le FROM signalement WHERE id = $1`,
        [req.params.id],
      );
      // Lecture d’un espace communal par l’admin du territoire : journalisée (BF-03).
      if (s && req.admin.role === 'admin_territoire') {
        await journaliser(q, req.admin, s.commune_id, { action: 'signalement.lire', cible: s.id, intervention: true });
      }
      return s ?? null;
    },
  },
  {
    // Import du référentiel d’un EPCI (T06) : super-admin seul. Les données
    // officielles ainsi écrites sont verrouillées en base (migration 0004).
    methode: 'post', chemin: '/api/admin/referentiel/epci/:siren',
    roles: ['super_admin'],
    executer: async (req, { pool, recupererEpci }) => {
      if (!SIREN.test(req.params.siren)) return { statut: 400, corps: { erreur: 'SIREN invalide' } };
      let donnees;
      try {
        donnees = await recupererEpci(req.params.siren);
      } catch (e) {
        return { statut: 502, corps: { erreur: 'référentiel indisponible', detail: e.message } };
      }
      return { statut: 200, corps: await importerEpci(pool, donnees, { utilisateur: req.admin.utilisateur_id }) };
    },
  },
  {
    methode: 'get', chemin: '/api/admin/territoires',
    roles: ['super_admin'],
    traiter: (q) => q.query('SELECT id, siren, nom, fictif FROM territoire ORDER BY nom')
      .then((r) => ({ lignes: r.rows })),
  },
  {
    // Fiche de sa commune (T10) : chaque champ avec sa source et son état.
    methode: 'get', chemin: '/api/admin/fiche',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      const { rows: [f] } = await q.query('SELECT * FROM commune_fiche WHERE commune_id = $1', [req.admin.commune_id]);
      return presenterFiche(f ?? { commune_id: req.admin.commune_id, provenance: {}, sources: [] });
    },
  },
  {
    // La mairie valide des champs préremplis : ils ne sont plus « à vérifier »,
    // et plus jamais écrasés par un préremplissage.
    methode: 'post', chemin: '/api/admin/fiche/valider',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const noms = req.body.champs;
      if (!Array.isArray(noms) || !noms.length || !noms.every((k) => Object.hasOwn(CHAMPS, k))) {
        return { statut: 400, corps: { erreur: 'champs attendus', permis: Object.keys(CHAMPS) } };
      }
      const r = await withContext(pool, contexteAdmin(req.admin), async (q) => {
        const v = await validerChamps(q, req.admin.commune_id, noms);
        if (v?.valides.length) await journaliser(q, req.admin, req.admin.commune_id, { action: 'fiche.valider', detail: { champs: v.valides } });
        return v;
      });
      return r ? { statut: 200, corps: r } : { statut: 409, corps: { erreur: 'aucune fiche préremplie' } };
    },
  },
  ...ROUTES_TERRITOIRE,
];

// Deux formes de route : traiter(q, req) s’exécute dans le contexte RLS de
// l’admin ; executer(req, outils) gère ses propres transactions (import…) et
// renvoie { statut, corps }.
export function routesAdmin(obtenirPool, dependances) {
  const router = Router();
  for (const r of ROUTES_ADMIN) {
    router[r.methode](r.chemin, exigerRole(...r.roles), async (req, res, next) => {
      try {
        if (req.params.id !== undefined && !UUID.test(req.params.id)) return res.status(404).json({ erreur: 'introuvable' });
        if (req.body === undefined) req.body = {};
        if (r.executer) {
          const { statut, corps } = await r.executer(req, { pool: obtenirPool(), ...dependances });
          return res.status(statut).json(corps);
        }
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
