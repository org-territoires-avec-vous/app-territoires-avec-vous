// Anomalies (BF-50) et supervision (BF-51) ; T19. Routes du registre ROUTES_ADMIN.
import { withContext, avantContexte } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { prefixeCommune, verifierEnvoi, RefusFichier } from '../lib/fichiers.js';
import { rapport, texteRapport } from '../lib/supervision.js';
import { textesMesures } from '../lib/mesures.js';
import { vueGenerale } from '../lib/vue-generale.js';

const TYPES = { bug: 'Bug', amelioration: 'Demande d’amélioration' };

export function lireAnomalie(b = {}) {
  const description = typeof b.description === 'string' ? b.description.trim() : '';
  const page = typeof b.page === 'string' ? b.page.trim() : '';
  if (!TYPES[b.type]) return { erreur: 'type : bug ou amelioration' };
  if (!page || page.length > 300) return { erreur: 'page concernée attendue (300 caractères au plus)' };
  if (!description || description.length > 4000) return { erreur: 'description attendue (4000 caractères au plus)' };
  if (b.capture_cle !== undefined && typeof b.capture_cle !== 'string') return { erreur: 'capture_cle invalide' };
  return { anomalie: { type: b.type, page, description, capture_cle: b.capture_cle ?? null } };
}

export const ROUTES_SUPERVISION = [
  {
    // Bouton d’anomalie de chaque espace admin : la commune (ou le territoire),
    // la page et la capture partent au super-admin, par e-mail et en base.
    methode: 'post', chemin: '/api/admin/anomalies',
    roles: ['admin_commune', 'admin_territoire', 'super_admin'],
    executer: async (req, { pool, stockage, envoyerMail }) => {
      const l = lireAnomalie(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const a = l.anomalie;
      const ctx = contexteAdmin(req.admin);
      let capture = null;
      if (a.capture_cle) {
        if (!req.admin.commune_id) return { statut: 400, corps: { erreur: 'capture : depuis un espace communal seulement' } };
        if (!stockage) return { statut: 503, corps: { erreur: 'stockage des fichiers non configuré' } };
        const prefixe = await withContext(pool, ctx, (q) => prefixeCommune(q, req.admin.commune_id));
        try {
          capture = await verifierEnvoi(stockage, prefixe, a.capture_cle);
        } catch (e) {
          if (e instanceof RefusFichier) return { statut: e.statut, corps: { erreur: e.message } };
          throw e;
        }
        if (capture.usage !== 'anomalie') return { statut: 400, corps: { erreur: 'capture : envoi d’anomalie attendu' } };
      }
      const cree = await withContext(pool, ctx, async (q) => {
        let media = null;
        if (capture) {
          ({ rows: [{ id: media }] } = await q.query(
            `INSERT INTO media (territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive) VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
            [req.admin.territoire_id, req.admin.commune_id, a.capture_cle, capture.type, capture.taille],
          ));
        }
        await q.query(
          `INSERT INTO anomalie (territoire_id, commune_id, auteur_id, type, page, description, capture_media) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [req.admin.territoire_id ?? null, req.admin.commune_id ?? null, req.admin.utilisateur_id, a.type, a.page, a.description, media],
        );
        const { rows: [c] } = req.admin.commune_id ? await q.query('SELECT nom FROM commune WHERE id = $1', [req.admin.commune_id]) : { rows: [] };
        const { rows: [t] } = req.admin.territoire_id ? await q.query('SELECT nom FROM territoire WHERE id = $1', [req.admin.territoire_id]) : { rows: [] };
        return { commune: c?.nom ?? null, territoire: t?.nom ?? null, capture: Boolean(media) };
      });
      // E-mail au super-admin : une panne d’envoi ne perd pas l’anomalie (enregistrée).
      let envoye = false;
      try {
        const { rows: [r] } = await avantContexte(pool, (q) => q.query('SELECT app.emails_super_admins() AS emails'));
        if (r.emails.length && envoyerMail) {
          await envoyerMail({
            a: r.emails.join(', '),
            sujet: `${TYPES[a.type]} : ${cree.commune ?? cree.territoire ?? 'plateforme'}`,
            texte: [`${TYPES[a.type]} remonté depuis un espace admin`, '',
              `Commune : ${cree.commune ?? 'aucune (espace du territoire ou de la plateforme)'}`,
              `Territoire : ${cree.territoire ?? 'aucun (plateforme)'}`,
              `Rôle : ${req.admin.role}`, `Page : ${a.page}`, `Description : ${a.description}`,
              `Capture : ${cree.capture ? 'jointe, à consulter dans la console' : 'aucune'}`].join('\n'),
          });
          envoye = true;
        }
      } catch (e) {
        console.error(`anomalie : e-mail au super-admin non envoyé (${e.message})`);
      }
      return { statut: 201, corps: { enregistree: true, capture: cree.capture, email: envoye } };
    },
  },
  {
    methode: 'get', chemin: '/api/admin/plateforme/anomalies',
    roles: ['super_admin'],
    traiter: async (q) => ({
      anomalies: (await q.query(
        `SELECT a.id, a.type, a.page, a.description, a.statut, a.cree_le, a.capture_media, a.commune_id, a.territoire_id, u.email AS auteur
           FROM anomalie a JOIN utilisateur u ON u.id = a.auteur_id ORDER BY a.cree_le DESC LIMIT 200`,
      )).rows,
    }),
  },
  {
    // Vue générale de la plateforme : tous les territoires, toutes les communes servies.
    methode: 'get', chemin: '/api/admin/plateforme/tableau',
    roles: ['super_admin'],
    traiter: (q) => vueGenerale(q),
  },
  {
    // Le contenu du mail quotidien, à la demande.
    methode: 'get', chemin: '/api/admin/plateforme/supervision',
    roles: ['super_admin'],
    executer: async (_req, { pool }) => { const r = await rapport(pool); return { statut: 200, corps: { ...r, textes: textesMesures(r.mesures), texte: texteRapport(r) } }; },
  },
];
