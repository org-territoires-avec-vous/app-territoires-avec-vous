// Signalements, côté mairie (BF-11, BF-17, BF-54 ; T14).
// Routes déclarées dans le registre ROUTES_ADMIN (testées par rôle).
import { withContext } from '../db/contexte.js';
import { contexteAdmin, UUID } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { STATUTS, lireEvenement, notifierHabitant } from '../lib/signalements.js';

const EMAIL = /^[^\s@,]{1,64}@[^\s@,]{1,253}$/;

// Catégories de la commune : la liste envoyée, dans l’ordre. Une catégorie
// n’est jamais supprimée (des signalements la citent) : elle se désactive.
export function lireCategories(liste) {
  if (!Array.isArray(liste) || liste.length === 0 || liste.length > 30) return { erreur: '1 à 30 catégories attendues' };
  const categories = [];
  for (const c of liste) {
    const libelle = typeof c.libelle === 'string' ? c.libelle.trim() : '';
    if (!libelle || libelle.length > 60) return { erreur: 'libellé attendu (60 caractères au plus)' };
    if (c.id !== undefined && !UUID.test(String(c.id))) return { erreur: 'identifiant invalide' };
    const dest = c.destinataires ?? [];
    if (!Array.isArray(dest) || dest.length > 10 || !dest.every((e) => typeof e === 'string' && EMAIL.test(e.trim()))) {
      return { erreur: 'destinataires : 10 adresses e-mail au plus' };
    }
    categories.push({ id: c.id ?? null, libelle, destinataires: dest.map((e) => e.trim().toLowerCase()), actif: c.actif !== false });
  }
  return { categories };
}

const lireLesCategories = (q) => q.query('SELECT id, libelle, destinataires, actif, ordre FROM signalement_categorie ORDER BY ordre')
  .then((r) => ({ categories: r.rows }));

export const ROUTES_SIGNALEMENTS = [
  {
    methode: 'get', chemin: '/api/admin/signalements',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      const statut = STATUTS.includes(req.query.statut) ? req.query.statut : null;
      const { rows } = await q.query(
        `SELECT s.id, s.statut, s.description, s.cree_le, s.clos_le, c.libelle AS categorie,
                s.photo_media IS NOT NULL AS photo, s.latitude IS NOT NULL AS position,
                s.latitude::float8 AS latitude, s.longitude::float8 AS longitude,
                CASE WHEN s.commune_origine_id <> s.commune_id THEN o.nom END AS origine
           FROM signalement s JOIN signalement_categorie c ON c.id = s.categorie_id
           LEFT JOIN commune o ON o.id = s.commune_origine_id
          WHERE s.commune_id = $1 AND ($2::statut_signalement IS NULL OR s.statut = $2)
          ORDER BY s.cree_le DESC LIMIT 200`, [req.admin.commune_id, statut],
      );
      return { signalements: rows };
    },
  },
  {
    // Statut, réponse publique, note interne. Statut ou réponse ⇒ push à
    // l’habitant ; la note interne n’en sort jamais.
    methode: 'post', chemin: '/api/admin/signalements/:id/evenement', ressource: 'signalement',
    roles: ['admin_commune'],
    executer: async (req, { pool, envoyerPush }) => {
      const e = lireEvenement(req.body);
      const r = await withContext(pool, contexteAdmin(req.admin), async (q) => {
        const { rows: [s] } = await q.query('SELECT id, territoire_id, commune_id, commune_origine_id, statut FROM signalement WHERE id = $1', [req.params.id]);
        if (!s) return null;
        if (e.erreur) return { statut: 400, corps: { erreur: e.erreur } };
        const d = e.donnees;
        await q.query(
          `INSERT INTO signalement_evenement (signalement_id, territoire_id, commune_id, statut, reponse, note_interne, auteur_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [s.id, s.territoire_id, s.commune_id, d.statut, d.reponse, d.note, req.admin.utilisateur_id],
        );
        if (d.statut) {
          await q.query(
            `UPDATE signalement SET statut = $2::statut_signalement,
                    clos_le = CASE WHEN $2::statut_signalement IN ('resolu', 'rejete') THEN coalesce(clos_le, now()) ELSE NULL END
              WHERE id = $1`, [s.id, d.statut],
          );
        }
        await journaliser(q, req.admin, s.commune_id, {
          action: 'signalement.traiter', cible: s.id,
          detail: { statut: d.statut, reponse: Boolean(d.reponse), note_interne: Boolean(d.note) },
        });
        const notification = await notifierHabitant(q, envoyerPush, s.id, d);
        return { statut: 200, corps: { statut: d.statut ?? s.statut, notification }, s };
      });
      if (!r) return { statut: 404, corps: { erreur: 'introuvable' } };
      // Abonnement expiré : mis en échec, jamais supprimé — dans le contexte
      // systeme de la commune d’ORIGINE, à qui l’abonnement appartient (décision 0056).
      if (r.corps?.notification?.expire) {
        await withContext(pool, { role: 'systeme', territoire: r.s.territoire_id, commune: r.s.commune_origine_id },
          (q) => q.query('UPDATE push_abonnement SET echec_le = now() WHERE id = $1', [r.corps.notification.expire]));
        delete r.corps.notification.expire;
      }
      return { statut: r.statut, corps: r.corps };
    },
  },
  {
    methode: 'get', chemin: '/api/admin/categories-signalement',
    roles: ['admin_commune'],
    traiter: lireLesCategories,
  },
  {
    methode: 'put', chemin: '/api/admin/categories-signalement',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const c = lireCategories(req.body.categories);
      if (c.erreur) return { statut: 400, corps: { erreur: c.erreur } };
      for (const [i, cat] of c.categories.entries()) {
        if (cat.id) {
          const { rowCount } = await q.query(
            'UPDATE signalement_categorie SET libelle = $2, destinataires = $3, actif = $4, ordre = $5 WHERE id = $1',
            [cat.id, cat.libelle, cat.destinataires, cat.actif, i + 1],
          );
          if (!rowCount) return { statut: 404, corps: { erreur: `catégorie inconnue : ${cat.id}` } };
        } else {
          await q.query(
            `INSERT INTO signalement_categorie (territoire_id, commune_id, libelle, destinataires, actif, ordre)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [req.admin.territoire_id, req.admin.commune_id, cat.libelle, cat.destinataires, cat.actif, i + 1],
          );
        }
      }
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'signalement.categories', detail: { nombre: c.categories.length } });
      return { statut: 200, corps: await lireLesCategories(q) };
    }),
  },
];
