// Carburants, côté intercommunalité (T29, décision 0058) : nommer une station
// pour tout le territoire, par son identifiant relevé sur
// prix-carburants.gouv.fr — jamais déduit d’une adresse ou d’un code postal.
// L’adresse que donne la source s’affiche à côté du nom saisi : un identifiant
// recopié de travers se voit. Une mairie ne nomme rien (RLS, test).
// Routes déclarées dans le registre ROUTES_ADMIN (testées par rôle).
import { withContext } from '../db/contexte.js';
import { journaliser } from '../lib/intervention.js';

const contexteTerritoire = (a) => ({ role: a.role, territoire: a.territoire_id ?? '', utilisateur: a.utilisateur_id });
export const ID_STATION = /^[0-9]{6,10}$/;

const lire = async (q) => {
  const { rows: noms } = await q.query(
    `SELECT n.station_id, n.nom, n.maj_le, s.adresse, s.cp, s.ville, s.enseigne, s.id IS NOT NULL AS connue
       FROM carburant_nom n LEFT JOIN carburant_station s ON s.id = n.station_id
      ORDER BY n.nom, n.station_id`,
  );
  const { rows: [flux] } = await q.query(
    'SELECT reussite_le, echec_le, motif, stations, enseignes_le, enseignes_echec_le, enseignes_motif, enseignes FROM carburant_flux');
  return { flux: flux ?? null, noms };
};

export const ROUTES_CARBURANTS = [
  {
    methode: 'get', chemin: '/api/admin/territoire/carburants',
    roles: ['admin_territoire'],
    traiter: lire,
  },
  {
    // Ce que dit la source d’un identifiant, avant de le nommer.
    methode: 'get', chemin: '/api/admin/territoire/carburants/stations/:station',
    roles: ['admin_territoire'],
    // Identifiant mal formé : 404 ; absent du flux lu : connue = false.
    traiter: async (q, req) => {
      if (!ID_STATION.test(req.params.station)) return null;
      const { rows: [s] } = await q.query('SELECT id, adresse, cp, ville, enseigne FROM carburant_station WHERE id = $1', [req.params.station]);
      return s ? { ...s, connue: true } : { id: req.params.station, connue: false };
    },
  },
  {
    methode: 'put', chemin: '/api/admin/territoire/carburants/stations/:station',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      const station = req.params.station;
      const nom = typeof req.body?.nom === 'string' ? req.body.nom.replace(/\s+/g, ' ').trim() : '';
      if (!ID_STATION.test(station)) return { statut: 400, corps: { erreur: 'identifiant de station : 6 à 10 chiffres' } };
      if (!nom || nom.length > 80) return { statut: 400, corps: { erreur: 'nom : 1 à 80 caractères' } };
      return withContext(pool, contexteTerritoire(req.admin), async (q) => {
        await q.query(
          `INSERT INTO carburant_nom (territoire_id, station_id, nom, auteur_id) VALUES ($1, $2, $3, $4)
           ON CONFLICT (territoire_id, station_id) DO UPDATE SET nom = excluded.nom, auteur_id = excluded.auteur_id, maj_le = now()`,
          [req.admin.territoire_id, station, nom, req.admin.utilisateur_id],
        );
        await journaliser(q, req.admin, null, { action: 'carburant.nommer', cible: null, detail: { station, nom } });
        return { statut: 200, corps: await lire(q) };
      });
    },
  },
  {
    // Retirer le nom : la station reprend celui de la source (sans effet s’il n’y en a pas).
    methode: 'delete', chemin: '/api/admin/territoire/carburants/stations/:station',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      const station = req.params.station;
      if (!ID_STATION.test(station)) return { statut: 400, corps: { erreur: 'identifiant de station : 6 à 10 chiffres' } };
      return withContext(pool, contexteTerritoire(req.admin), async (q) => {
        const { rowCount } = await q.query('DELETE FROM carburant_nom WHERE station_id = $1', [station]);
        if (rowCount) await journaliser(q, req.admin, null, { action: 'carburant.retirer_nom', cible: null, detail: { station } });
        return { statut: 200, corps: await lire(q) };
      });
    },
  },
];
