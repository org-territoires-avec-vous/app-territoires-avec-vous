// MEL, côté mairie (BF-55 ; T18). Routes déclarées dans le registre
// ROUTES_ADMIN (testées par rôle et par commune).
import { creerMistral, lireArbre } from '../lib/mel.js';
import { lireCorrection } from '../lib/mel-correction.js';
import { journaliser } from '../lib/intervention.js';
import { avantContexte, withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { creerLimite } from '../lib/limite.js';
import { RefusScan, lireAdresseSite, proposer } from '../lib/scan-site.js';
import { lireProposition } from '../lib/faq-partage.js';
import { CATEGORIES_MEL, lireCategorie } from '../lib/mel-categories.js';

// FAQ saisie par la mairie (décision 0042) : question 300, réponse 2000 caractères.
function lireEntree(b = {}) {
  const question = typeof b.question === 'string' ? b.question.trim() : '';
  const reponse = typeof b.reponse === 'string' ? b.reponse.trim() : '';
  if (!question || question.length > 300 || !reponse || reponse.length > 2000) return { erreur: 'question (300 caractères) et réponse (2000) attendues' };
  if (b.active !== undefined && typeof b.active !== 'boolean') return { erreur: 'active : oui ou non' };
  const c = lireCategorie(b.categorie);
  if (c.erreur) return { erreur: c.erreur };
  return { entree: { question, reponse, active: b.active ?? true, categorie: c.categorie } };
}
// Lecture du site : 5 par heure et par commune (chaque lecture coûte jusqu’à 15 pages).
// Compteur en base (décision 0078) : partagé par toutes les instances.
const limiteScan = creerLimite({ nom: 'mel-scan', max: 5, fenetreMs: 3600_000 });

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
    // Pour une entrée de la commune : sa dernière proposition au territoire (T28).
    traiter: async (q) => ({
      categories: CATEGORIES_MEL,
      entrees: (await q.query(
        `SELECT f.id, f.question, f.reponse, f.source, f.active, f.maj_le, f.categorie,
                CASE WHEN f.commune_id IS NOT NULL THEN 'commune' WHEN f.territoire_id IS NOT NULL THEN 'territoire' ELSE 'plateforme' END AS niveau,
                (SELECT jsonb_build_object('statut', p.statut, 'motif', p.motif_refus, 'le', coalesce(p.traite_le, p.cree_le))
                   FROM faq_proposition p WHERE p.faq_id = f.id ORDER BY p.cree_le DESC LIMIT 1) AS proposition
           FROM faq_entree f ORDER BY (f.commune_id IS NULL), (f.territoire_id IS NULL), f.priorite, f.question`,
      )).rows,
    }),
  },
  {
    // Ajouter une question à la FAQ de la commune (MEL y répond sans IA).
    methode: 'post', chemin: '/api/admin/mel/faq',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const l = lireEntree(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      return withContext(pool, contexteAdmin(req.admin), async (q) => {
        const { rows: [r] } = await q.query(
          `INSERT INTO faq_entree (territoire_id, commune_id, question, reponse, priorite, source, active, categorie)
           VALUES ($1, $2, $3, $4, 50, 'saisie', $5, $6) RETURNING id`,
          [req.admin.territoire_id, req.admin.commune_id, l.entree.question, l.entree.reponse, l.entree.active, l.entree.categorie],
        );
        await journaliser(q, req.admin, req.admin.commune_id, { action: 'mel.faq', cible: r.id });
        return { statut: 201, corps: { id: r.id } };
      });
    },
  },
  {
    // Modifier ou désactiver une entrée de la commune (celles du territoire et de la plateforme ne se touchent pas ici).
    methode: 'put', chemin: '/api/admin/mel/faq/:id', ressource: 'faq_entree',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const { rows: [e] } = await q.query('SELECT id FROM faq_entree WHERE id = $1 AND commune_id = $2', [req.params.id, req.admin.commune_id]);
      if (!e) return { statut: 404, corps: { erreur: 'introuvable' } };
      const l = lireEntree(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      // Catégorie absente du corps : inchangée (un retrait ne la perd pas).
      await q.query(`UPDATE faq_entree SET question = $2, reponse = $3, active = $4,
                       categorie = CASE WHEN $6 THEN categorie ELSE $5 END, maj_le = now() WHERE id = $1`,
        [e.id, l.entree.question, l.entree.reponse, l.entree.active, l.entree.categorie, req.body?.categorie === undefined]);
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'mel.faq', cible: e.id, detail: { active: l.entree.active } });
      return { statut: 200, corps: { id: e.id, ...l.entree } };
    }),
  },
  {
    // Proposer une entrée de la commune au territoire (T28) : l’intercommunalité
    // la relira ; l’entrée locale reste active pendant ce temps.
    methode: 'post', chemin: '/api/admin/mel/faq/:id/proposer', ressource: 'faq_entree',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const { rows: [e] } = await q.query('SELECT id, question, reponse FROM faq_entree WHERE id = $1 AND commune_id = $2', [req.params.id, req.admin.commune_id]);
      if (!e) return { statut: 404, corps: { erreur: 'introuvable' } };
      const l = lireProposition(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const { rows: [r] } = await q.query(
        `INSERT INTO faq_proposition (territoire_id, commune_id, faq_id, question, reponse, commentaire, propose_par)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (faq_id) WHERE statut = 'proposee' DO NOTHING RETURNING id`,
        [req.admin.territoire_id, req.admin.commune_id, e.id, e.question, e.reponse, l.commentaire, req.admin.utilisateur_id],
      );
      if (!r) return { statut: 409, corps: { erreur: 'déjà proposée, en attente de l’intercommunalité' } };
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'mel.proposer', cible: e.id, detail: { proposition: r.id } });
      return { statut: 201, corps: { id: r.id, statut: 'proposee' } };
    }),
  },
  {
    // Lire le site de la commune : propositions mot pour mot, à relire (rien n’est enregistré ici).
    methode: 'post', chemin: '/api/admin/mel/scanner',
    roles: ['admin_commune'],
    executer: async (req, { pool, scannerSite }) => {
      const a = lireAdresseSite(req.body?.url);
      if (a.erreur) return { statut: 400, corps: { erreur: a.erreur } };
      if (!scannerSite) return { statut: 503, corps: { erreur: 'lecture de site non configurée' } };
      if (!(await avantContexte(pool, (q) => limiteScan(q, req.admin.commune_id)))) return { statut: 429, corps: { erreur: 'cinq lectures par heure au plus, réessayez plus tard' } };
      try {
        const { pages, erreurs } = await scannerSite(a.url);
        return { statut: 200, corps: { pages: pages.length, erreurs: erreurs.length, suggestions: proposer(pages) } };
      } catch (e) {
        if (e instanceof RefusScan) return { statut: 400, corps: { erreur: e.message } };
        return { statut: 502, corps: { erreur: 'site injoignable pour le moment' } };
      }
    },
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
      // Clé, modèle, budget et prix tous présents : sinon MEL n’appelle pas l’IA.
      ia_configuree: creerMistral() !== null,
    }),
  },
];
