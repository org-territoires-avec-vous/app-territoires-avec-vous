// Marchés, côté mairie (T27, décision 0057). Routes déclarées dans le registre
// ROUTES_ADMIN (testées par rôle et par ressource) ; chaque écriture est journalisée.
// Pas de suppression : un marché qui s’arrête se désactive (la trace reste), comme une idée se masque.
import { withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { dateParis, dateValide, jourIso, lireAnnulation, lireMarche } from '../lib/marches.js';

const CHAMPS = `m.id, m.nom, m.lieu, m.latitude::float8 AS latitude, m.longitude::float8 AS longitude, m.jours,
  to_char(m.heure_debut, 'HH24:MI') AS heure_debut, to_char(m.heure_fin, 'HH24:MI') AS heure_fin,
  to_char(m.du, 'YYYY-MM-DD') AS du, to_char(m.au, 'YYYY-MM-DD') AS au, m.actif, m.maj_le,
  coalesce((SELECT jsonb_agg(jsonb_build_object('date', to_char(a.date, 'YYYY-MM-DD'), 'motif', a.motif) ORDER BY a.date)
              FROM marche_annulation a WHERE a.marche_id = m.id AND a.date >= (now() AT TIME ZONE 'Europe/Paris')::date), '[]'::jsonb) AS annulations`;

const valeurs = (d) => [d.nom, d.lieu, d.latitude, d.longitude, d.jours, d.heure_debut, d.heure_fin, d.du, d.au, d.actif];

// La ressource visible sous la RLS de la commune, ou 404.
const avecMarche = (fn) => async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
  const { rows: [m] } = await q.query(`SELECT ${CHAMPS} FROM marche m WHERE m.id = $1`, [req.params.id]);
  if (!m) return { statut: 404, corps: { erreur: 'introuvable' } };
  return fn(q, req, m);
});

export const ROUTES_MARCHES = [
  {
    methode: 'get', chemin: '/api/admin/marches',
    roles: ['admin_commune'],
    traiter: async (q) => ({ marches: (await q.query(`SELECT ${CHAMPS} FROM marche m ORDER BY NOT m.actif, m.nom`)).rows }),
  },
  {
    methode: 'post', chemin: '/api/admin/marches',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const l = lireMarche(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      return withContext(pool, contexteAdmin(req.admin), async (q) => {
        const { rows: [m] } = await q.query(
          `INSERT INTO marche (territoire_id, commune_id, nom, lieu, latitude, longitude, jours, heure_debut, heure_fin, du, au, actif, auteur_id)
           VALUES ($11, $12, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $13) RETURNING id`,
          [...valeurs(l.donnees), req.admin.territoire_id, req.admin.commune_id, req.admin.utilisateur_id],
        );
        await journaliser(q, req.admin, req.admin.commune_id, { action: 'marche.creer', cible: m.id, detail: { nom: l.donnees.nom } });
        return { statut: 201, corps: { id: m.id } };
      });
    },
  },
  {
    methode: 'put', chemin: '/api/admin/marches/:id', ressource: 'marche',
    roles: ['admin_commune'],
    executer: avecMarche(async (q, req, m) => {
      const l = lireMarche(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      await q.query(
        `UPDATE marche SET nom = $1, lieu = $2, latitude = $3, longitude = $4, jours = $5, heure_debut = $6, heure_fin = $7,
                du = $8, au = $9, actif = $10, maj_le = now() WHERE id = $11`, [...valeurs(l.donnees), m.id],
      );
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'marche.modifier', cible: m.id, detail: { nom: l.donnees.nom, actif: l.donnees.actif } });
      return { statut: 200, corps: { id: m.id } };
    }),
  },
  {
    // Annuler une date précise : un jour de marché, dans sa période, pas passé.
    methode: 'post', chemin: '/api/admin/marches/:id/annulations', ressource: 'marche',
    roles: ['admin_commune'],
    executer: avecMarche(async (q, req, m) => {
      const l = lireAnnulation(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const { date, motif } = l.donnees;
      if (date < dateParis()) return { statut: 400, corps: { erreur: 'date passée' } };
      if (!m.jours.includes(jourIso(date)) || (m.du && date < m.du) || (m.au && date > m.au)) return { statut: 400, corps: { erreur: 'pas de marché ce jour-là' } };
      await q.query(
        `INSERT INTO marche_annulation (marche_id, territoire_id, commune_id, date, motif) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (marche_id, date) DO UPDATE SET motif = EXCLUDED.motif`,
        [m.id, req.admin.territoire_id, req.admin.commune_id, date, motif],
      );
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'marche.annuler', cible: m.id, detail: { date, motif } });
      return { statut: 200, corps: { date, motif } };
    }),
  },
  {
    // Rétablir une date annulée (`?date=AAAA-MM-JJ`).
    methode: 'delete', chemin: '/api/admin/marches/:id/annulations', ressource: 'marche',
    roles: ['admin_commune'],
    executer: avecMarche(async (q, req, m) => {
      const date = req.query.date;
      if (!dateValide(date)) return { statut: 400, corps: { erreur: 'date : AAAA-MM-JJ' } };
      const { rowCount } = await q.query('DELETE FROM marche_annulation WHERE marche_id = $1 AND date = $2', [m.id, date]);
      if (rowCount) await journaliser(q, req.admin, req.admin.commune_id, { action: 'marche.retablir', cible: m.id, detail: { date } });
      return { statut: 200, corps: { retablie: rowCount > 0 } };
    }),
  },
];
