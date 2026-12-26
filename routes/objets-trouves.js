// Objets trouvés, côté mairie (décision 0091). Routes déclarées dans le registre
// ROUTES_ADMIN (testées par rôle et par ressource) ; chaque écriture est
// journalisée. Pas de suppression : un objet remis se marque « rendu », et l’on
// revient en arrière en cas d’erreur.
import { withContext } from '../db/contexte.js';
import { contexteAdmin } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { lireObjet } from '../lib/objets-trouves.js';

const CHAMPS = `id, nom, lieu, to_char(trouve_le, 'YYYY-MM-DD') AS trouve_le, rendu`;

export const ROUTES_OBJETS_TROUVES = [
  {
    methode: 'get', chemin: '/api/admin/objets-trouves',
    roles: ['admin_commune'],
    traiter: async (q) => ({
      objets: (await q.query(`SELECT ${CHAMPS} FROM objet_trouve ORDER BY rendu, trouve_le DESC, cree_le DESC LIMIT 300`)).rows,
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
        const { rows: [o] } = await q.query(
          `INSERT INTO objet_trouve (territoire_id, commune_id, nom, lieu, trouve_le, rendu, auteur_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [req.admin.territoire_id, req.admin.commune_id, d.nom, d.lieu, d.trouve_le, d.rendu, req.admin.utilisateur_id],
        );
        await journaliser(q, req.admin, req.admin.commune_id, { action: 'objet.creer', cible: o.id, detail: { nom: d.nom } });
        return { statut: 201, corps: { id: o.id } };
      });
    },
  },
  {
    methode: 'put', chemin: '/api/admin/objets-trouves/:id', ressource: 'objet_trouve',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      // Visible sous la RLS de la commune, ou 404.
      const { rows: [o] } = await q.query('SELECT id, rendu FROM objet_trouve WHERE id = $1', [req.params.id]);
      if (!o) return { statut: 404, corps: { erreur: 'introuvable' } };
      const l = lireObjet(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const d = l.donnees;
      await q.query('UPDATE objet_trouve SET nom = $1, lieu = $2, trouve_le = $3, rendu = $4, maj_le = now() WHERE id = $5', [d.nom, d.lieu, d.trouve_le, d.rendu, o.id]);
      await journaliser(q, req.admin, req.admin.commune_id, { action: d.rendu && !o.rendu ? 'objet.rendre' : 'objet.modifier', cible: o.id, detail: { nom: d.nom } });
      return { statut: 200, corps: { id: o.id } };
    }),
  },
];
