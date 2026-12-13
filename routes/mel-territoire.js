// FAQ de MEL du territoire, côté intercommunalité (T28, décision 0057) :
// propositions des mairies à valider ou refuser, entrées du territoire saisies
// directement, suggestions de partage. Aucune question d’habitant n’est lue
// ici : la base le refuse (politique pas_intercommunalite de mel_question).
import { withContext } from '../db/contexte.js';
import { journaliser } from '../lib/intervention.js';
import { communesAyantReponse, lireRefus, lireValidation, suggestions } from '../lib/faq-partage.js';
import { modelesPour } from '../lib/mel-modeles.js';
import { CATEGORIES_MEL, lireCategorie } from '../lib/mel-categories.js';

const contexteTerritoire = (a) => ({ role: a.role, territoire: a.territoire_id ?? '', utilisateur: a.utilisateur_id });
const avecTerritoire = (fn) => async (req, { pool }) => withContext(pool, contexteTerritoire(req.admin), (q) => fn(q, req));

function lireEntree(b = {}) {
  const v = lireValidation(b);
  if (v.erreur) return v;
  if (b.active !== undefined && typeof b.active !== 'boolean') return { erreur: 'active : oui ou non' };
  const c = lireCategorie(b.categorie);
  if (c.erreur) return { erreur: c.erreur };
  return { ...v, active: b.active ?? true, categorie: c.categorie };
}

// Modèles proposés au territoire (décision 0060) : son SIREN, ou le département d’une de ses communes.
async function modelesDuTerritoire(q) {
  const { rows: [t] } = await q.query('SELECT siren FROM territoire WHERE id = app.territoire()');
  const { rows } = await q.query(
    'SELECT DISTINCT btrim(departement) AS d FROM commune WHERE territoire_id = app.territoire() AND departement IS NOT NULL',
  );
  return t ? modelesPour({ siren: t.siren, departements: rows.map((r) => r.d) }) : [];
}

const proposition = (q, id) => q.query(
  `SELECT p.id, p.commune_id, p.faq_id, p.statut FROM faq_proposition p WHERE p.id = $1`, [id],
).then((r) => r.rows[0] ?? null);

export const ROUTES_MEL_TERRITOIRE = [
  {
    methode: 'get', chemin: '/api/admin/territoire/mel',
    roles: ['admin_territoire'],
    traiter: async (q) => {
      const { rows: communes } = await q.query(
        `SELECT f.id, f.commune_id, c.nom AS commune, f.question, f.active FROM faq_entree f
           JOIN commune c ON c.id = f.commune_id AND c.territoire_id = f.territoire_id
          WHERE f.commune_id IS NOT NULL`,
      );
      const { rows: territoire } = await q.query(
        `SELECT id, question, reponse, source, active, maj_le, service_id IS NOT NULL AS service, modele, categorie
           FROM faq_entree WHERE territoire_id = app.territoire() AND commune_id IS NULL ORDER BY active DESC, question`,
      );
      const { rows: propositions } = await q.query(
        `SELECT p.id, p.question, p.reponse, p.commentaire, p.statut, p.motif_refus, p.cree_le, p.traite_le, p.commune_id, c.nom AS commune,
                (SELECT f.categorie FROM faq_entree f WHERE f.id = p.faq_id) AS categorie
           FROM faq_proposition p JOIN commune c ON c.id = p.commune_id AND c.territoire_id = p.territoire_id
          ORDER BY (p.statut <> 'proposee'), p.cree_le DESC LIMIT 200`,
      );
      const enAttente = propositions.filter((p) => p.statut === 'proposee');
      const ajoutes = new Set(territoire.map((e) => e.modele).filter(Boolean));
      const modeles = (await modelesDuTerritoire(q))
        .map((m) => ({ id: m.id, question: m.question, reponse: m.reponse, origine: m.origine, categorie: m.categorie, ajoute: ajoutes.has(m.id) }));
      return {
        categories: CATEGORIES_MEL,
        modeles,
        propositions: propositions.map((p) => ({ ...p, communes_avec_reponse: communesAyantReponse(p.question, communes, p.commune_id) })),
        entrees: territoire,
        suggestions: suggestions(communes, { territoire: territoire.filter((t) => t.active), enAttente }),
      };
    },
  },
  {
    // Valider : le texte relu devient une entrée du territoire (commune_id nul).
    methode: 'post', chemin: '/api/admin/territoire/mel/propositions/:id/valider', ressource: 'faq_proposition',
    roles: ['admin_territoire'],
    executer: avecTerritoire(async (q, req) => {
      const p = await proposition(q, req.params.id);
      if (!p) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (p.statut !== 'proposee') return { statut: 409, corps: { erreur: 'proposition déjà traitée' } };
      const v = lireValidation(req.body);
      if (v.erreur) return { statut: 400, corps: { erreur: v.erreur } };
      const c = lireCategorie(req.body?.categorie);
      if (c.erreur) return { statut: 400, corps: { erreur: c.erreur } };
      // Sans choix de l’intercommunalité, la catégorie est celle de l’entrée proposée (décision 0065).
      const { rows: [source] } = await q.query('SELECT categorie, icone FROM faq_entree WHERE id = $1', [p.faq_id]);
      const { rows: [e] } = await q.query(
        `INSERT INTO faq_entree (territoire_id, commune_id, question, reponse, priorite, source, categorie, icone)
         VALUES ($1, NULL, $2, $3, 80, 'partage', $4, $5) RETURNING id`,
        [req.admin.territoire_id, v.question, v.reponse, req.body?.categorie === undefined ? (source?.categorie ?? null) : c.categorie, source?.icone ?? null],
      );
      await q.query(`UPDATE faq_proposition SET statut = 'validee', entree_id = $2, traite_par = $3, traite_le = now() WHERE id = $1`,
        [p.id, e.id, req.admin.utilisateur_id]);
      await journaliser(q, req.admin, null, { action: 'mel.valider_partage', cible: p.id, detail: { entree: e.id, commune: p.commune_id } });
      return { statut: 200, corps: { statut: 'validee', entree_id: e.id } };
    }),
  },
  {
    methode: 'post', chemin: '/api/admin/territoire/mel/propositions/:id/refuser', ressource: 'faq_proposition',
    roles: ['admin_territoire'],
    executer: avecTerritoire(async (q, req) => {
      const p = await proposition(q, req.params.id);
      if (!p) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (p.statut !== 'proposee') return { statut: 409, corps: { erreur: 'proposition déjà traitée' } };
      const r = lireRefus(req.body);
      if (r.erreur) return { statut: 400, corps: { erreur: r.erreur } };
      await q.query(`UPDATE faq_proposition SET statut = 'refusee', motif_refus = $2, traite_par = $3, traite_le = now() WHERE id = $1`,
        [p.id, r.motif, req.admin.utilisateur_id]);
      await journaliser(q, req.admin, null, { action: 'mel.refuser_partage', cible: p.id, detail: { commune: p.commune_id } });
      return { statut: 200, corps: { statut: 'refusee' } };
    }),
  },
  {
    // Modèles de FAQ du territoire (décision 0060) : ajout en un clic d’une
    // règle de son département ou de son intercommunalité, une seule fois.
    methode: 'post', chemin: '/api/admin/territoire/mel/modeles/:modele',
    roles: ['admin_territoire'],
    executer: avecTerritoire(async (q, req) => {
      const m = (await modelesDuTerritoire(q)).find((x) => x.id === req.params.modele);
      if (!m) return { statut: 400, corps: { erreur: 'modèle inconnu pour ce territoire' } };
      const { rows: [e] } = await q.query(
        `INSERT INTO faq_entree (territoire_id, commune_id, question, motif, reponse, priorite, source, modele, categorie, icone)
         VALUES ($1, NULL, $2, $3, $4, 80, 'reprise_mat', $5, $6, $7)
         ON CONFLICT (territoire_id, modele) WHERE modele IS NOT NULL DO NOTHING RETURNING id`,
        [req.admin.territoire_id, m.question, m.motif, m.reponse, m.id, m.categorie, m.icone],
      );
      if (!e) return { statut: 409, corps: { erreur: 'modèle déjà ajouté à la FAQ du territoire' } };
      await journaliser(q, req.admin, null, { action: 'mel.modele_territoire', cible: e.id, detail: { modele: m.id } });
      return { statut: 201, corps: { id: e.id } };
    }),
  },
  {
    // Saisie directe d’une entrée du territoire.
    methode: 'post', chemin: '/api/admin/territoire/mel/faq',
    roles: ['admin_territoire'],
    executer: avecTerritoire(async (q, req) => {
      const l = lireEntree(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const { rows: [e] } = await q.query(
        `INSERT INTO faq_entree (territoire_id, commune_id, question, reponse, priorite, source, active, categorie)
         VALUES ($1, NULL, $2, $3, 80, 'saisie', $4, $5) RETURNING id`,
        [req.admin.territoire_id, l.question, l.reponse, l.active, l.categorie],
      );
      await journaliser(q, req.admin, null, { action: 'mel.faq_territoire', cible: e.id });
      return { statut: 201, corps: { id: e.id } };
    }),
  },
  {
    // Modifier ou désactiver une entrée du territoire ; celles d’un service
    // intercommunal suivent leur fiche (T26) et ne se modifient pas ici.
    methode: 'put', chemin: '/api/admin/territoire/mel/faq/:id', ressource: 'faq_territoire',
    roles: ['admin_territoire'],
    executer: avecTerritoire(async (q, req) => {
      const { rows: [e] } = await q.query(
        'SELECT id, service_id FROM faq_entree WHERE id = $1 AND territoire_id = $2 AND commune_id IS NULL', [req.params.id, req.admin.territoire_id],
      );
      if (!e) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (e.service_id) return { statut: 409, corps: { erreur: 'entrée d’un service intercommunal : modifiez la fiche du service' } };
      const l = lireEntree(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      // Catégorie absente du corps : inchangée.
      await q.query(`UPDATE faq_entree SET question = $2, reponse = $3, active = $4,
                       categorie = CASE WHEN $6 THEN categorie ELSE $5 END, maj_le = now() WHERE id = $1`,
        [e.id, l.question, l.reponse, l.active, l.categorie, req.body?.categorie === undefined]);
      await journaliser(q, req.admin, null, { action: 'mel.faq_territoire', cible: e.id, detail: { active: l.active } });
      return { statut: 200, corps: { id: e.id } };
    }),
  },
];
