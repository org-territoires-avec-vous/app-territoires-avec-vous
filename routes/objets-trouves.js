// Objets trouvés, côté mairie (décision 0091). Routes déclarées dans le registre
// ROUTES_ADMIN (testées par rôle et par ressource) ; chaque écriture est
// journalisée. Pas de suppression : un objet remis se marque « rendu », et l’on
// revient en arrière en cas d’erreur. Sa photo, elle, est effacée du stockage :
// remplacée, retirée, ou objet rendu.
import { withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { lireObjet } from '../lib/objets-trouves.js';

const CHAMPS = `o.id, o.nom, o.lieu, to_char(o.trouve_le, 'YYYY-MM-DD') AS trouve_le, o.rendu, o.photo_media, m.cle_objet`;

// Une photo envoyée pour cet usage par la commune, et qu’aucun autre objet ne porte.
const photoValide = async (q, media, objet = null) => !media || (await q.query(
  `SELECT 1 FROM media m WHERE m.id = $1 AND m.commune_id = app.commune() AND NOT m.prive AND m.cle_objet LIKE '%/objet/%'
      AND NOT EXISTS (SELECT 1 FROM objet_trouve o WHERE o.photo_media = m.id AND o.id IS DISTINCT FROM $2::uuid)`, [media, objet],
)).rowCount === 1;
const PHOTO_INCONNUE = { statut: 400, corps: { erreur: 'photo inconnue' } };

export const ROUTES_OBJETS_TROUVES = [
  {
    methode: 'get', chemin: '/api/admin/objets-trouves',
    roles: ['admin_commune'],
    executer: (req, { pool, stockage }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const { rows } = await q.query(`SELECT ${CHAMPS} FROM objet_trouve o LEFT JOIN media m ON m.id = o.photo_media ORDER BY o.rendu, o.trouve_le DESC, o.cree_le DESC LIMIT 300`);
      return { statut: 200, corps: { objets: rows.map(({ cle_objet: cle, ...o }) => ({ ...o, photo: stockage && cle ? stockage.urlPublique(cle) : null })) } };
    }),
  },
  {
    methode: 'post', chemin: '/api/admin/objets-trouves',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const l = lireObjet(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const d = l.donnees;
      return withContext(pool, contexteAdmin(req.admin), async (q) => {
        if (!(await photoValide(q, d.photo_media))) return PHOTO_INCONNUE;
        const { rows: [o] } = await q.query(
          `INSERT INTO objet_trouve (territoire_id, commune_id, nom, lieu, trouve_le, rendu, auteur_id, photo_media) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [req.admin.territoire_id, req.admin.commune_id, d.nom, d.lieu, d.trouve_le, d.rendu, req.admin.utilisateur_id, d.photo_media ?? null],
        );
        await journaliser(q, req.admin, req.admin.commune_id, { action: 'objet.creer', cible: o.id, detail: { nom: d.nom } });
        return { statut: 201, corps: { id: o.id } };
      });
    },
  },
  {
    methode: 'put', chemin: '/api/admin/objets-trouves/:id', ressource: 'objet_trouve',
    roles: ['admin_commune'],
    executer: async (req, { pool, stockage }) => {
      let ancienne = null;
      const r = await withContext(pool, contexteAdmin(req.admin), async (q) => {
        // Visible sous la RLS de la commune, ou 404.
        const { rows: [o] } = await q.query('SELECT id, rendu, photo_media FROM objet_trouve WHERE id = $1', [req.params.id]);
        if (!o) return { statut: 404, corps: { erreur: 'introuvable' } };
        const l = lireObjet(req.body);
        if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
        const d = l.donnees;
        const photo = d.photo_media === undefined ? o.photo_media : d.photo_media;
        if (!(await photoValide(q, photo, o.id))) return PHOTO_INCONNUE;
        await q.query('UPDATE objet_trouve SET nom = $1, lieu = $2, trouve_le = $3, rendu = $4, photo_media = $5, maj_le = now() WHERE id = $6', [d.nom, d.lieu, d.trouve_le, d.rendu, photo, o.id]);
        if (o.photo_media && o.photo_media !== photo) {
          ancienne = (await q.query('DELETE FROM media WHERE id = $1 RETURNING cle_objet', [o.photo_media])).rows[0]?.cle_objet ?? null;
        }
        await journaliser(q, req.admin, req.admin.commune_id, { action: d.rendu && !o.rendu ? 'objet.rendre' : 'objet.modifier', cible: o.id, detail: { nom: d.nom } });
        return { statut: 200, corps: { id: o.id } };
      });
      // Après la transaction : un fichier absent vaut mieux qu’une ligne orpheline.
      if (ancienne) await stockage?.supprimer(ancienne).catch((e) => console.error(`objets trouvés : photo non effacée du stockage (${e.message})`));
      return r;
    },
  },
];
