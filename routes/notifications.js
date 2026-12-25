// Notifications de la mairie (décision 0090) : qui reçoit un e-mail pour les
// signalements et les idées, et à quel rythme. Routes déclarées dans ROUTES_ADMIN.
import { withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { CATEGORIES } from '../lib/idees.js';
import { DEFAUTS, chargerReglages, lireReglages } from '../lib/notifications.js';

async function lire(q, communeId) {
  const r = await chargerReglages(q, communeId);
  // Une adresse inscrite dans une catégorie avant cet écran y figure, au rythme par défaut.
  const emails = [...new Set([...r.destinataires.keys(), ...r.categories.flatMap((c) => c.destinataires)])].sort();
  return {
    mairie: r.mairie,
    destinataires: emails.map((email) => {
      const d = r.destinataires.get(email);
      return { email, signalements: d?.signalements ?? DEFAUTS.signalements, idees: d?.idees ?? DEFAUTS.idees, themes: d?.themes ?? [],
        categories: r.categories.filter((c) => c.destinataires.includes(email)).map((c) => c.id) };
    }),
    categories: r.categories.map(({ id, libelle, actif }) => ({ id, libelle, actif })),
    themes: Object.entries(CATEGORIES).map(([code, libelle]) => ({ code, libelle })),
  };
}

export const ROUTES_NOTIFICATIONS = [
  {
    methode: 'get', chemin: '/api/admin/notifications',
    roles: ['admin_commune'],
    traiter: (q, req) => lire(q, req.admin.commune_id),
  },
  {
    methode: 'put', chemin: '/api/admin/notifications',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const l = lireReglages(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const { mairie, destinataires } = l.reglages;
      const { territoire_id: t, commune_id: c } = req.admin;
      const { rows: cats } = await q.query('SELECT id FROM signalement_categorie WHERE commune_id = $1', [c]);
      const connues = new Set(cats.map((x) => x.id));
      if (destinataires.some((d) => d.categories.some((id) => !connues.has(id)))) return { statut: 400, corps: { erreur: 'catégorie inconnue' } };
      await q.query('DELETE FROM notification_destinataire WHERE commune_id = $1 AND email IS NOT NULL AND email <> ALL($2)', [c, destinataires.map((d) => d.email)]);
      for (const d of [{ email: null, themes: [], ...mairie }, ...destinataires]) {
        // Rythme changé : le prochain résumé repart de maintenant, sans redire ce qui a déjà été envoyé.
        await q.query(
          `INSERT INTO notification_destinataire AS n (territoire_id, commune_id, email, signalements, idees, themes)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (commune_id, email) DO UPDATE SET signalements = EXCLUDED.signalements, idees = EXCLUDED.idees, themes = EXCLUDED.themes,
             signalements_le = CASE WHEN n.signalements = EXCLUDED.signalements THEN n.signalements_le ELSE now() END,
             idees_le = CASE WHEN n.idees = EXCLUDED.idees THEN n.idees_le ELSE now() END`,
          [t, c, d.email, d.signalements, d.idees, d.themes]);
      }
      for (const { id } of cats) {
        await q.query('UPDATE signalement_categorie SET destinataires = $2 WHERE id = $1', [id, destinataires.filter((d) => d.categories.includes(id)).map((d) => d.email)]);
      }
      await journaliser(q, req.admin, c, { action: 'notifications.modifier', detail: { destinataires: destinataires.length } });
      return { statut: 200, corps: await lire(q, c) };
    }),
  },
];
