// MEL, côté mairie (BF-55 ; T18). Routes déclarées dans le registre
// ROUTES_ADMIN (testées par rôle et par commune).
import { lireArbre } from '../lib/mel.js';
import { lireCorrection } from '../lib/mel-correction.js';
import { journaliser } from '../lib/intervention.js';
import { withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';

// Ordre du mail de correction : sans réponse, IA à vérifier, arbre, le reste.
const RANG = `CASE WHEN origine = 'aucune' THEN 1 WHEN origine IN ('ia', 'cache') AND a_verifier THEN 2 WHEN origine = 'arbre' THEN 3 ELSE 4 END`;
const SUPPRIMEE = '(question supprimée par la mairie)';

const question = (q, id) => q.query(
  'SELECT id, territoire_id, commune_id, question, reponse, origine, faq_id, traitee FROM mel_question WHERE id = $1', [id],
).then((r) => r.rows[0] ?? null);

export const ROUTES_MEL = [
  {
    methode: 'get', chemin: '/api/admin/mel/questions',
    roles: ['admin_commune'],
    traiter: async (q, req) => ({
      questions: (await q.query(
        `SELECT id, question, reponse, origine, a_verifier, traitee, faq_id, cree_le FROM mel_question
          WHERE commune_id = $1 ORDER BY (traitee IS NOT NULL), ${RANG}, cree_le DESC LIMIT 500`, [req.admin.commune_id],
      )).rows,
    }),
  },
  {
    methode: 'post', chemin: '/api/admin/mel/questions/:id/valider', ressource: 'mel_question',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      const m = await question(q, req.params.id);
      if (!m) return null;
      if (m.traitee === 'supprimee') return { traitee: m.traitee };
      await q.query(`UPDATE mel_question SET traitee = 'validee', a_verifier = false WHERE id = $1`, [m.id]);
      await journaliser(q, req.admin, m.commune_id, { action: 'mel.valider', cible: m.id });
      return { traitee: 'validee' };
    },
  },
  {
    // « Corriger » : la réponse de la mairie devient une entrée de la FAQ de la
    // commune (la plus locale gagne), utilisée par MEL dès la question suivante.
    methode: 'post', chemin: '/api/admin/mel/questions/:id/corriger', ressource: 'mel_question',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
        const m = await question(q, req.params.id);
        if (!m) return { statut: 404, corps: { erreur: 'introuvable' } };
        if (m.traitee === 'supprimee') return { statut: 409, corps: { erreur: 'question supprimée' } };
        const c = lireCorrection(req.body);
        if (c.erreur) return { statut: 400, corps: { erreur: c.erreur } };
        const libelle = c.question ?? m.question;
        // Une correction déjà faite pour cette question (entrée de la commune) est modifiée, pas dupliquée.
        const { rows: [existante] } = m.faq_id
          ? await q.query(`SELECT id FROM faq_entree WHERE id = $1 AND commune_id = $2 AND source = 'correction'`, [m.faq_id, m.commune_id])
          : { rows: [] };
        let faqId;
        if (existante) {
          await q.query('UPDATE faq_entree SET question = $2, reponse = $3, active = true, maj_le = now() WHERE id = $1', [existante.id, libelle, c.reponse]);
          faqId = existante.id;
        } else {
          ({ rows: [{ id: faqId }] } = await q.query(
            `INSERT INTO faq_entree (territoire_id, commune_id, question, reponse, source) VALUES ($1, $2, $3, $4, 'correction') RETURNING id`,
            [m.territoire_id, m.commune_id, libelle, c.reponse],
          ));
        }
        await q.query(`UPDATE mel_question SET traitee = 'corrigee', a_verifier = false, faq_id = $2 WHERE id = $1`, [m.id, faqId]);
        await journaliser(q, req.admin, m.commune_id, { action: 'mel.corriger', cible: m.id, detail: { faq: faqId } });
        return { statut: 200, corps: { traitee: 'corrigee', faq_id: faqId } };
    }),
  },
  {
    // Données personnelles dans une question : le texte est effacé (la ligne
    // reste, sans rien de l’habitant, jusqu’à la purge des 30 jours).
    methode: 'post', chemin: '/api/admin/mel/questions/:id/supprimer', ressource: 'mel_question',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      const m = await question(q, req.params.id);
      if (!m) return null;
      await q.query(`UPDATE mel_question SET question = $2, reponse = NULL, traitee = 'supprimee', a_verifier = false WHERE id = $1`, [m.id, SUPPRIMEE]);
      await journaliser(q, req.admin, m.commune_id, { action: 'mel.supprimer', cible: m.id });
      return { traitee: 'supprimee' };
    },
  },
  {
    // FAQ visible par la commune : la sienne (modifiable), celle du territoire et de la plateforme.
    methode: 'get', chemin: '/api/admin/mel/faq',
    roles: ['admin_commune'],
    traiter: async (q) => ({
      entrees: (await q.query(
        `SELECT id, question, reponse, source, active, maj_le,
                CASE WHEN commune_id IS NOT NULL THEN 'commune' WHEN territoire_id IS NOT NULL THEN 'territoire' ELSE 'plateforme' END AS niveau
           FROM faq_entree ORDER BY (commune_id IS NULL), (territoire_id IS NULL), priorite, question`,
      )).rows,
    }),
  },
  {
    methode: 'get', chemin: '/api/admin/mel/arbre',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      const { rows: [a] } = await q.query('SELECT arbre, maj_le FROM mel_arbre WHERE commune_id = $1', [req.admin.commune_id]);
      return { arbre: a?.arbre ?? null, maj_le: a?.maj_le ?? null };
    },
  },
  {
    methode: 'put', chemin: '/api/admin/mel/arbre',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const l = lireArbre(req.body?.arbre);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      await q.query(
        `INSERT INTO mel_arbre (commune_id, territoire_id, arbre) VALUES ($1, $2, $3)
         ON CONFLICT (commune_id) DO UPDATE SET arbre = excluded.arbre, maj_le = now()`,
        [req.admin.commune_id, req.admin.territoire_id, l.arbre],
      );
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'mel.arbre' });
      return { statut: 200, corps: { arbre: l.arbre } };
    }),
  },
  {
    // Consommation de Mistral du mois, face au budget (super-admin).
    methode: 'get', chemin: '/api/admin/plateforme/mel/consommation',
    roles: ['super_admin'],
    traiter: async (q) => ({
      mois: (await q.query('SELECT mois::text, appels, jetons_entree, jetons_sortie, cout_eur::float8 FROM mel_consommation ORDER BY mois DESC LIMIT 12')).rows,
      budget_mensuel_eur: Number.isFinite(Number(process.env.MISTRAL_BUDGET_MENSUEL_EUR)) && process.env.MISTRAL_BUDGET_MENSUEL_EUR !== ''
        ? Number(process.env.MISTRAL_BUDGET_MENSUEL_EUR) : null,
    }),
  },
];
