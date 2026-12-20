// Annuaire des associations et des entreprises, côté mairie (T31, décision
// 0068). Publié SANS relecture : la mairie n’a rien à valider. Elle peut, si
// elle le veut, masquer une fiche (avec un motif), indiquer l’adresse de la
// page de ses associations et relancer une lecture. Routes déclarées dans
// ROUTES_ADMIN (testées par rôle).
import { avantContexte, withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { lireAdresseSite } from '../lib/scan-site.js';
import { GENRES, importerAssociations, importerEntreprises, oublierAssociationsLues } from '../lib/annuaire.js';
import { creerLimite } from '../lib/limite.js';

const CLE = /^(siret:[0-9]{14}|nom:[a-z0-9 ]{1,200}|rna:W[0-9A-Z]{9})$/;
// Compteur en base (décision 0078) : partagé par toutes les instances.
const limiteLecture = creerLimite({ nom: 'annuaire-lecture', max: 5, fenetreMs: 3600_000 });

export async function lireAnnuaireAdmin(q, communeId) {
  const { rows: [p] } = await q.query(
    `SELECT p.associations_page, p.associations_url, p.associations_le, p.associations_etat, p.entreprises_le, p.entreprises_etat,
            f.site_internet
       FROM commune c LEFT JOIN commune_preference p ON p.commune_id = c.id LEFT JOIN commune_fiche f ON f.commune_id = c.id
      WHERE c.id = $1`, [communeId],
  );
  const { rows: fiches } = await q.query(
    `SELECT f.genre, f.cle, f.nom, f.activite, f.description, f.adresse, f.telephone, f.email, f.site, f.source, f.source_url, f.lu_le,
            m.motif AS masque_motif, m.le AS masque_le, m.par_email AS masque_par,
            k.par_email AS complete_par, k.le AS complete_le, k.identifiant AS complete_identifiant
       FROM annuaire_fiche f LEFT JOIN annuaire_masque m ON m.commune_id = f.commune_id AND m.genre = f.genre AND m.cle = f.cle
       LEFT JOIN annuaire_complement k ON k.commune_id = f.commune_id AND k.genre = f.genre AND k.cle = f.cle
      WHERE f.commune_id = $1 ORDER BY f.genre, f.nom`, [communeId],
  );
  // Masques dont la fiche n’est plus dans la source : gardés, et montrés.
  const { rows: orphelins } = await q.query(
    `SELECT m.genre, m.cle, m.nom, m.motif AS masque_motif, m.le AS masque_le, m.par_email AS masque_par FROM annuaire_masque m
      WHERE m.commune_id = $1 AND NOT EXISTS (SELECT 1 FROM annuaire_fiche f WHERE f.commune_id = m.commune_id AND f.genre = m.genre AND f.cle = m.cle)
      ORDER BY m.genre, m.nom`, [communeId],
  );
  const parGenre = (g) => fiches.filter((f) => f.genre === g);
  return {
    site_internet: p?.site_internet ?? null,
    associations: {
      page: p?.associations_page ?? null, url: p?.associations_url ?? null, le: p?.associations_le ?? null, etat: p?.associations_etat ?? null,
      fiches: parGenre('association'),
    },
    entreprises: { le: p?.entreprises_le ?? null, etat: p?.entreprises_etat ?? null, fiches: parGenre('entreprise') },
    masques_hors_source: orphelins,
  };
}

const lireGenreCle = (b) => {
  if (!GENRES.includes(b?.genre)) return { erreur: 'genre : association ou entreprise' };
  if (typeof b.cle !== 'string' || !CLE.test(b.cle)) return { erreur: 'fiche inconnue' };
  return { genre: b.genre, cle: b.cle };
};

export const ROUTES_ANNUAIRE = [
  {
    methode: 'get', chemin: '/api/admin/annuaire',
    roles: ['admin_commune'],
    traiter: (q, req) => lireAnnuaireAdmin(q, req.admin.commune_id),
  },
  {
    // Adresse de la page des associations (facultative : sans elle, la page est cherchée sur le site).
    methode: 'put', chemin: '/api/admin/annuaire/page',
    roles: ['admin_commune'],
    executer: (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const v = req.body?.associations_page;
      let page = null;
      if (v !== null && v !== '') {
        const a = lireAdresseSite(v);
        if (a.erreur) return { erreur: `page des associations : ${a.erreur}` };
        page = a.url;
      }
      await q.query('INSERT INTO commune_preference (commune_id, territoire_id) VALUES ($1, $2) ON CONFLICT (commune_id) DO NOTHING', [req.admin.commune_id, req.admin.territoire_id]);
      const { rows: [avant] } = await q.query('SELECT associations_page FROM commune_preference WHERE commune_id = $1', [req.admin.commune_id]);
      await q.query('UPDATE commune_preference SET associations_page = $2, associations_essai_le = NULL WHERE commune_id = $1', [req.admin.commune_id, page]);
      return { page, change: (avant?.associations_page ?? null) !== page };
    }).then(async ({ page, change, erreur }) => {
      if (erreur) return { statut: 400, corps: { erreur } };
      // Adresse changée ou effacée : la liste lue sur l’ancienne page s’en va
      // avec elle (une mauvaise adresse se corrige, décision 0068).
      const retirees = change ? await oublierAssociationsLues(pool, { commune_id: req.admin.commune_id, territoire_id: req.admin.territoire_id }) : 0;
      await withContext(pool, contexteAdmin(req.admin), (q) => journaliser(q, req.admin, req.admin.commune_id, { action: 'annuaire.page', detail: { page, retirees } }));
      return { statut: 200, corps: { associations_page: page, retirees } };
    }),
  },
  {
    // Effacer les associations lues sur le site (lecture fausse, mauvaise page) :
    // celles déclarées par elles-mêmes et les masques restent. La prochaine
    // lecture repart de zéro.
    methode: 'post', chemin: '/api/admin/annuaire/effacer',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const retirees = await oublierAssociationsLues(pool, { commune_id: req.admin.commune_id, territoire_id: req.admin.territoire_id }, 'liste effacée par la mairie');
      await withContext(pool, contexteAdmin(req.admin), (q) => journaliser(q, req.admin, req.admin.commune_id, { action: 'annuaire.effacer', detail: { retirees } }));
      return { statut: 200, corps: { retirees } };
    },
  },
  {
    // Relire maintenant une source (cinq lectures par heure et par commune au plus).
    methode: 'post', chemin: '/api/admin/annuaire/lire',
    roles: ['admin_commune'],
    executer: async (req, { pool, fetchAnnuaire, lookupAnnuaire, limiteAnnuaire = limiteLecture }) => {
      const genre = req.body?.genre;
      if (!GENRES.includes(genre)) return { statut: 400, corps: { erreur: 'genre : association ou entreprise' } };
      if (!(await avantContexte(pool, (q) => limiteAnnuaire(q, `${req.admin.commune_id}|${genre}`)))) return { statut: 429, corps: { erreur: 'cinq lectures par heure au plus, réessayez plus tard' } };
      const { rows: [c] } = await withContext(pool, contexteAdmin(req.admin), (q) => q.query(
        `SELECT c.id AS commune_id, c.territoire_id, c.code_insee::text, c.nom, f.site_internet, p.associations_page
           FROM commune c LEFT JOIN commune_fiche f ON f.commune_id = c.id LEFT JOIN commune_preference p ON p.commune_id = c.id
          WHERE c.id = $1`, [req.admin.commune_id],
      ));
      const options = { ...(fetchAnnuaire && { fetch: fetchAnnuaire }), ...(lookupAnnuaire && { lookup: lookupAnnuaire }) };
      const r = genre === 'association' ? await importerAssociations(pool, c, options) : await importerEntreprises(pool, c, options);
      await withContext(pool, contexteAdmin(req.admin), (q) => journaliser(q, req.admin, req.admin.commune_id, { action: 'annuaire.lire', detail: { genre, ok: r.ok } }));
      return { statut: 200, corps: { ok: r.ok, etat: r.etat } };
    },
  },
  {
    // Le seul geste de la mairie, facultatif : masquer une fiche, avec un motif.
    methode: 'post', chemin: '/api/admin/annuaire/masquer',
    roles: ['admin_commune'],
    executer: (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const g = lireGenreCle(req.body);
      if (g.erreur) return { statut: 400, corps: { erreur: g.erreur } };
      const motif = typeof req.body.motif === 'string' ? req.body.motif.trim() : '';
      if (!motif || motif.length > 300) return { statut: 400, corps: { erreur: 'motif obligatoire (300 caractères au plus)' } };
      const { rows: [f] } = await q.query('SELECT nom FROM annuaire_fiche WHERE commune_id = $1 AND genre = $2 AND cle = $3', [req.admin.commune_id, g.genre, g.cle]);
      if (!f) return { statut: 404, corps: { erreur: 'introuvable' } };
      await q.query(
        `INSERT INTO annuaire_masque (territoire_id, commune_id, genre, cle, nom, motif, auteur_id) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (commune_id, genre, cle) DO UPDATE SET motif = EXCLUDED.motif, nom = EXCLUDED.nom, auteur_id = EXCLUDED.auteur_id, le = now()`,
        [req.admin.territoire_id, req.admin.commune_id, g.genre, g.cle, f.nom, motif, req.admin.utilisateur_id],
      );
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'annuaire.masquer', detail: { genre: g.genre, cle: g.cle, motif } });
      return { statut: 200, corps: { masque: true } };
    }),
  },
  {
    methode: 'post', chemin: '/api/admin/annuaire/afficher',
    roles: ['admin_commune'],
    executer: (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const g = lireGenreCle(req.body);
      if (g.erreur) return { statut: 400, corps: { erreur: g.erreur } };
      const { rowCount } = await q.query('DELETE FROM annuaire_masque WHERE commune_id = $1 AND genre = $2 AND cle = $3', [req.admin.commune_id, g.genre, g.cle]);
      if (!rowCount) return { statut: 404, corps: { erreur: 'introuvable' } };
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'annuaire.afficher', detail: { genre: g.genre, cle: g.cle } });
      return { statut: 200, corps: { masque: false } };
    }),
  },
];
