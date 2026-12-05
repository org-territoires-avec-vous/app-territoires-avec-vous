// Déchetteries, côté comcom (BF-07 ; T16). Routes déclarées dans le registre
// ROUTES_ADMIN (testées par rôle). Données du territoire : seul son admin écrit
// (politique `ecrire` de la base) ; aucune commune n’y touche.
import { withContext } from '../db/contexte.js';
import { journaliser } from '../lib/intervention.js';
import { lireFermetures, lireSite } from '../lib/dechetteries.js';

const contexteTerritoire = (a) => ({ role: 'admin_territoire', territoire: a.territoire_id, utilisateur: a.utilisateur_id });
const CHAMPS = `id, nom, adresse, latitude::float8 AS latitude, longitude::float8 AS longitude, horaires_ete, horaires_hiver,
  bascule_ete, bascule_hiver, dechets_acceptes, actif`;

async function lireSites(q) {
  const { rows: sites } = await q.query(`SELECT ${CHAMPS} FROM dechetterie ORDER BY nom`);
  const { rows: f } = await q.query(`SELECT dechetterie_id, du::text, au::text, motif FROM dechetterie_fermeture ORDER BY du`);
  return sites.map((s) => ({ ...s, fermetures: f.filter((x) => x.dechetterie_id === s.id).map(({ dechetterie_id: _, ...x }) => x) }));
}

const valeurs = (s) => [s.nom, s.adresse, s.latitude, s.longitude, JSON.stringify(s.horaires_ete), JSON.stringify(s.horaires_hiver),
  s.bascule_ete, s.bascule_hiver, s.dechets_acceptes, s.actif];

export const ROUTES_DECHETTERIES = [
  {
    methode: 'get', chemin: '/api/admin/territoire/dechetteries',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => withContext(pool, contexteTerritoire(req.admin), async (q) => ({ statut: 200, corps: { dechetteries: await lireSites(q) } })),
  },
  {
    methode: 'post', chemin: '/api/admin/territoire/dechetteries',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      const l = lireSite(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      return withContext(pool, contexteTerritoire(req.admin), async (q) => {
        const { rows: [d] } = await q.query(
          `INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver, dechets_acceptes, actif)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
          [req.admin.territoire_id, ...valeurs(l.site)],
        );
        await journaliser(q, req.admin, null, { action: 'dechetterie.creer', cible: d.id });
        return { statut: 201, corps: { id: d.id } };
      });
    },
  },
  {
    methode: 'put', chemin: '/api/admin/territoire/dechetteries/:id', ressource: 'dechetterie',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => withContext(pool, contexteTerritoire(req.admin), async (q) => {
      const { rows: [d] } = await q.query('SELECT id FROM dechetterie WHERE id = $1', [req.params.id]);
      if (!d) return { statut: 404, corps: { erreur: 'introuvable' } };
      const l = lireSite(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      await q.query(
        `UPDATE dechetterie SET nom = $2, adresse = $3, latitude = $4, longitude = $5, horaires_ete = $6, horaires_hiver = $7,
                bascule_ete = $8, bascule_hiver = $9, dechets_acceptes = $10, actif = $11 WHERE id = $1`,
        [d.id, ...valeurs(l.site)],
      );
      await journaliser(q, req.admin, null, { action: 'dechetterie.modifier', cible: d.id });
      return { statut: 200, corps: { id: d.id } };
    }),
  },
  {
    // Fermetures exceptionnelles : la liste envoyée remplace celle du site.
    methode: 'put', chemin: '/api/admin/territoire/dechetteries/:id/fermetures', ressource: 'dechetterie',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => withContext(pool, contexteTerritoire(req.admin), async (q) => {
      const { rows: [d] } = await q.query('SELECT id, territoire_id FROM dechetterie WHERE id = $1', [req.params.id]);
      if (!d) return { statut: 404, corps: { erreur: 'introuvable' } };
      const l = lireFermetures(req.body.fermetures);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      await q.query('DELETE FROM dechetterie_fermeture WHERE dechetterie_id = $1', [d.id]);
      for (const f of l.fermetures) {
        await q.query('INSERT INTO dechetterie_fermeture (dechetterie_id, territoire_id, du, au, motif) VALUES ($1, $2, $3, $4, $5)',
          [d.id, d.territoire_id, f.du, f.au, f.motif]);
      }
      await journaliser(q, req.admin, null, { action: 'dechetterie.fermetures', cible: d.id, detail: { nombre: l.fermetures.length } });
      return { statut: 200, corps: { fermetures: l.fermetures } };
    }),
  },
];

export { lireSites };
