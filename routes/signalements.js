// Signalements, côté mairie (BF-11, BF-17, BF-54 ; T14).
// Routes déclarées dans le registre ROUTES_ADMIN (testées par rôle).
import { withContext } from '../db/contexte.js';
import { contexteAdmin, UUID } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { STATUTS, lireEvenement, notifierHabitant } from '../lib/signalements.js';
import { lireTransmission, messageTransmission, nomPiece, reponseParDefaut } from '../lib/transmission.js';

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
    // Réglés dans l’onglet Notifications (décision 0090) : non envoyés, ils restent tels quels.
    const dest = c.destinataires ?? [];
    if (!Array.isArray(dest) || dest.length > 10 || !dest.every((e) => typeof e === 'string' && EMAIL.test(e.trim()))) {
      return { erreur: 'destinataires : 10 adresses e-mail au plus' };
    }
    categories.push({ id: c.id ?? null, libelle, destinataires: c.destinataires === undefined ? null : dest.map((e) => e.trim().toLowerCase()), actif: c.actif !== false });
  }
  return { categories };
}

// Abonnement expiré : mis en échec, jamais supprimé — dans le contexte
// systeme de la commune d’ORIGINE, à qui l’abonnement appartient (décision 0056).
async function marquerExpire(pool, s, notification) {
  if (!notification?.expire) return;
  await withContext(pool, { role: 'systeme', territoire: s.territoire_id, commune: s.commune_origine_id },
    (q) => q.query('UPDATE push_abonnement SET echec_le = now() WHERE id = $1', [notification.expire]));
  delete notification.expire;
}

const lireLesCategories = (q) => q.query('SELECT id, libelle, destinataires, actif, ordre FROM signalement_categorie ORDER BY ordre')
  .then((r) => ({ categories: r.rows }));

export const ROUTES_SIGNALEMENTS = [
  {
    methode: 'get', chemin: '/api/admin/signalements',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      // « transmis » n’est pas un statut : un filtre sur la dernière transmission (T25).
      const transmis = req.query.statut === 'transmis';
      const statut = STATUTS.includes(req.query.statut) ? req.query.statut : null;
      const { rows } = await q.query(
        `SELECT s.id, s.statut, s.description, s.cree_le, s.clos_le, c.libelle AS categorie,
                s.photo_media IS NOT NULL AS photo, s.latitude IS NOT NULL AS position,
                s.latitude::float8 AS latitude, s.longitude::float8 AS longitude,
                CASE WHEN s.commune_origine_id <> s.commune_id THEN o.nom END AS origine,
                t.le AS transmis_le, t.transmis_a
           FROM signalement s JOIN signalement_categorie c ON c.id = s.categorie_id
           LEFT JOIN commune o ON o.id = s.commune_origine_id
           LEFT JOIN LATERAL (SELECT le, transmis_a FROM signalement_evenement
                               WHERE signalement_id = s.id AND transmis_a IS NOT NULL ORDER BY le DESC LIMIT 1) t ON true
          WHERE s.commune_id = $1 AND ($2::statut_signalement IS NULL OR s.statut = $2)
            AND (NOT $3 OR t.le IS NOT NULL)
          ORDER BY s.cree_le DESC LIMIT 200`, [req.admin.commune_id, statut, transmis],
      );
      // Pour le bouton « Transmettre à … » (T25) : sans adresse, il est grisé.
      const { rows: [t] } = await q.query('SELECT nom, email_signalements FROM territoire WHERE id = $1', [req.admin.territoire_id]);
      return { signalements: rows, intercommunalite: { nom: t?.nom ?? null, email: t?.email_signalements ?? null } };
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
        return { statut: 200, corps: { statut: d.statut ?? s.statut }, s };
      });
      if (!r) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (r.s) {
        r.corps.notification = await notifierHabitant(pool, contexteAdmin(req.admin), envoyerPush, r.s.id, e.donnees);
        await marquerExpire(pool, r.s, r.corps.notification);
      }
      return { statut: r.statut, corps: r.corps };
    },
  },
  {
    // Transmettre à l’intercommunalité (T25) : un e-mail à l’adresse qu’elle a
    // indiquée, la photo en pièce jointe, ni contact ni jeton de l’habitant.
    // Envoi d’abord, marquage ensuite : un échec ne laisse rien de « transmis ».
    methode: 'post', chemin: '/api/admin/signalements/:id/transmettre', ressource: 'signalement',
    roles: ['admin_commune'],
    executer: async (req, { pool, envoyerMail, envoyerPush, stockage }) => {
      const t = lireTransmission(req.body);
      const s = await withContext(pool, contexteAdmin(req.admin), async (q) => {
        const { rows: [r] } = await q.query(
          `SELECT s.id, s.territoire_id, s.commune_id, s.commune_origine_id, s.description, s.cree_le,
                  s.latitude::float8 AS latitude, s.longitude::float8 AS longitude,
                  s.photo_media IS NOT NULL AS photo, m.cle_objet, m.type_mime AS type_photo,
                  c.libelle AS categorie, co.nom AS commune, f.email AS email_mairie, f.telephone AS telephone_mairie,
                  te.nom AS territoire, te.email_signalements,
                  (SELECT max(le) FROM signalement_evenement WHERE signalement_id = s.id AND transmis_a IS NOT NULL) AS deja
             FROM signalement s JOIN signalement_categorie c ON c.id = s.categorie_id
             JOIN commune co ON co.id = s.commune_id JOIN territoire te ON te.id = s.territoire_id
             LEFT JOIN commune_fiche f ON f.commune_id = s.commune_id
             LEFT JOIN media m ON m.id = s.photo_media
            WHERE s.id = $1`, [req.params.id],
        );
        return r ?? null;
      });
      if (!s) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (t.erreur) return { statut: 400, corps: { erreur: t.erreur } };
      if (!s.email_signalements) return { statut: 409, corps: { erreur: 'L’intercommunalité n’a pas indiqué d’adresse' } };
      if (s.deja && !t.donnees.confirmer) {
        return { statut: 409, corps: { erreur: 'déjà transmis : confirmer pour transmettre de nouveau', transmis_le: s.deja } };
      }
      if (!envoyerMail) return { statut: 503, corps: { erreur: 'envoi d’e-mails non configuré' } };
      const pieces = [];
      try {
        if (s.photo) {
          if (!stockage || !s.cle_objet) throw new Error('stockage des fichiers non configuré');
          pieces.push({ nom: nomPiece(s), type: s.type_photo, contenu: await stockage.lire(s.cle_objet) });
        }
        const m = messageTransmission(s, t.donnees);
        await envoyerMail({ a: s.email_signalements, sujet: m.sujet, texte: m.texte, pieces });
      } catch (e) {
        console.error(`signalement ${s.id} : transmission à l’intercommunalité non envoyée (${e.message})`);
        return { statut: 502, corps: { erreur: `e-mail non envoyé : ${e.message}` } };
      }
      const reponse = t.donnees.reponse ?? reponseParDefaut(s.territoire);
      await withContext(pool, contexteAdmin(req.admin), async (q) => {
        await q.query(
          `INSERT INTO signalement_evenement (signalement_id, territoire_id, commune_id, statut, reponse, note_interne, auteur_id, transmis_a)
           VALUES ($1, $2, $3, 'en_cours', $4, $5, $6, $7)`,
          [s.id, s.territoire_id, s.commune_id, reponse,
            t.donnees.message ? `Message à l’intercommunalité : ${t.donnees.message}` : null, req.admin.utilisateur_id, s.email_signalements],
        );
        await q.query(`UPDATE signalement SET statut = 'en_cours', clos_le = NULL WHERE id = $1`, [s.id]);
        await journaliser(q, req.admin, s.commune_id, {
          action: 'signalement.transmettre', cible: s.id,
          detail: { a: s.email_signalements, photo: s.photo, nouvelle: Boolean(s.deja) },
        });
      });
      const r = await notifierHabitant(pool, contexteAdmin(req.admin), envoyerPush, s.id, { statut: 'en_cours', reponse });
      await marquerExpire(pool, s, r);
      return { statut: 200, corps: { statut: 'en_cours', transmis_a: s.email_signalements, reponse, notification: r } };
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
            'UPDATE signalement_categorie SET libelle = $2, destinataires = coalesce($3::text[], destinataires), actif = $4, ordre = $5 WHERE id = $1',
            [cat.id, cat.libelle, cat.destinataires, cat.actif, i + 1],
          );
          if (!rowCount) return { statut: 404, corps: { erreur: `catégorie inconnue : ${cat.id}` } };
        } else {
          await q.query(
            `INSERT INTO signalement_categorie (territoire_id, commune_id, libelle, destinataires, actif, ordre)
             VALUES ($1, $2, $3, coalesce($4::text[], '{}'), $5, $6)`,
            [req.admin.territoire_id, req.admin.commune_id, cat.libelle, cat.destinataires, cat.actif, i + 1],
          );
        }
      }
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'signalement.categories', detail: { nombre: c.categories.length } });
      return { statut: 200, corps: await lireLesCategories(q) };
    }),
  },
];
