// Formulaire d’arrivée (BF-61, BF-62 ; T20, décision 0030). Routes du registre ROUTES_ADMIN.
import { withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { etat, validerEtape, terminer, kit, lireLancement, lireFaq } from '../lib/arrivee.js';

const enCommune = (pool, admin, fn) => withContext(pool, contexteAdmin(admin), fn);

export const ROUTES_ARRIVEE = [
  {
    // L’état du parcours : étapes faites, ce qui manque, prochaine étape, calendrier.
    methode: 'get', chemin: '/api/admin/arrivee',
    roles: ['admin_commune'],
    traiter: (q, req) => etat(q, req.admin.commune_id),
  },
  {
    methode: 'post', chemin: '/api/admin/arrivee/valider',
    roles: ['admin_commune'],
    executer: (req, { pool }) => enCommune(pool, req.admin, async (q) => {
      const r = await validerEtape(q, req.admin, req.body.etape);
      if (r.statut === 200) await journaliser(q, req.admin, req.admin.commune_id, { action: 'arrivee.valider', cible: req.body.etape });
      return r;
    }),
  },
  {
    // Date de lancement (J0) : le calendrier type en découle ; null l’efface.
    methode: 'put', chemin: '/api/admin/arrivee/lancement',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const l = lireLancement(req.body.date);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      return enCommune(pool, req.admin, async (q) => {
        await q.query(
          `INSERT INTO commune_arrivee (commune_id, territoire_id, lancement_le) VALUES ($1, $2, $3)
           ON CONFLICT (commune_id) DO UPDATE SET lancement_le = EXCLUDED.lancement_le`,
          [req.admin.commune_id, req.admin.territoire_id, l.date],
        );
        return { statut: 200, corps: { lancement: l.date } };
      });
    },
  },
  {
    // Les questions fréquentes saisies à l’arrivée (source « arrivee »).
    methode: 'get', chemin: '/api/admin/arrivee/faq',
    roles: ['admin_commune'],
    traiter: async (q, req) => ({
      entrees: (await q.query(
        `SELECT question, reponse FROM faq_entree WHERE commune_id = $1 AND source = 'arrivee' ORDER BY priorite, question`, [req.admin.commune_id],
      )).rows,
    }),
  },
  {
    // Remplacées en bloc ; les corrections de la mairie (source « correction ») ne sont pas touchées.
    methode: 'put', chemin: '/api/admin/arrivee/faq',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const l = lireFaq(req.body.entrees);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      return enCommune(pool, req.admin, async (q) => {
        await q.query(`DELETE FROM faq_entree WHERE commune_id = $1 AND source = 'arrivee'`, [req.admin.commune_id]);
        for (const [i, e] of l.entrees.entries()) {
          await q.query(
            `INSERT INTO faq_entree (territoire_id, commune_id, question, reponse, priorite, source) VALUES ($1, $2, $3, $4, $5, 'arrivee')`,
            [req.admin.territoire_id, req.admin.commune_id, e.question, e.reponse, 10 + i],
          );
        }
        await journaliser(q, req.admin, req.admin.commune_id, { action: 'arrivee.faq', detail: { nombre: l.entrees.length } });
        return { statut: 200, corps: { nombre: l.entrees.length } };
      });
    },
  },
  {
    // Fin du parcours : la commune passe « active » si les étapes obligatoires sont faites.
    methode: 'post', chemin: '/api/admin/arrivee/terminer',
    roles: ['admin_commune'],
    executer: (req, { pool }) => enCommune(pool, req.admin, async (q) => {
      const r = await terminer(q, req.admin);
      if (r.statut === 200) await journaliser(q, req.admin, req.admin.commune_id, { action: 'arrivee.terminer' });
      return r;
    }),
  },
  {
    methode: 'get', chemin: '/api/admin/arrivee/kit',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const k = await enCommune(pool, req.admin, (q) => kit(q, req.admin.commune_id));
      if (!k) return { statut: 404, corps: { erreur: 'introuvable' } };
      return k.erreur ? { statut: 409, corps: { erreur: k.erreur } } : { statut: 200, corps: k };
    },
  },
  {
    // L’admin du territoire suit l’arrivée de ses communes (lecture seule).
    methode: 'get', chemin: '/api/admin/territoire/communes/:id/arrivee', ressource: 'commune',
    roles: ['admin_territoire'],
    traiter: (q, req) => etat(q, req.params.id),
  },
];
