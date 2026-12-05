// Console du territoire (BF-01, BF-02, BF-03 ; T08). Routes déclarées dans le
// registre ROUTES_ADMIN (routes/admin.js) : leurs rôles y sont testés.
//
// L’admin du territoire : liste et active les communes, invite leurs admins,
// publie dans le canal « Territoire » (toutes les communes ou une sélection).
// Toute action sur une commune passe par intervenir() : journalisée.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withContext } from '../db/contexte.js';
import { intervenir } from '../lib/intervention.js';
import { UUID } from '../lib/acces.js';

const I = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'i18n', 'fr.json'), 'utf8')).invitation;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]+$/;
const texte = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null);
const contexteTerritoire = (a) => ({ role: 'admin_territoire', territoire: a.territoire_id, utilisateur: a.utilisateur_id });

export const ROUTES_TERRITOIRE = [
  {
    methode: 'get', chemin: '/api/admin/territoire/communes',
    roles: ['admin_territoire'],
    traiter: (q) => q.query('SELECT id, code_insee, nom, slug, statut, population FROM commune ORDER BY nom')
      .then((r) => ({ lignes: r.rows })),
  },
  {
    // Activer une commune importée (ou suspendue) : elle entre « en arrivée »
    // et devient consultable ; elle passe « active » au terme de l’arrivée (T20).
    methode: 'post', chemin: '/api/admin/territoire/communes/:id/activer', ressource: 'commune',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      const r = await intervenir(pool, req.admin, req.params.id, { action: 'commune.activer' }, async (q, c) => {
        if (!['importee', 'suspendue'].includes(c.statut)) return { statut: 409, corps: { erreur: `commune déjà ${c.statut}` } };
        await q.query(`UPDATE commune SET statut = 'en_arrivee' WHERE id = $1`, [c.id]);
        return { statut: 200, corps: { id: c.id, statut: 'en_arrivee' } };
      });
      return r ?? { statut: 404, corps: { erreur: 'introuvable' } };
    },
  },
  {
    // Inviter un admin de la commune : compte créé s’il n’existe pas, rôle
    // admin_commune (jamais un autre), e-mail avec l’adresse de la commune.
    methode: 'post', chemin: '/api/admin/territoire/communes/:id/admins', ressource: 'commune',
    roles: ['admin_territoire'],
    executer: async (req, { pool, envoyerMail }) => {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const nom = texte(req.body?.nom, 200);
      const valide = EMAIL.test(email) && email.length <= 254 && nom;
      // Commune vérifiée avant la requête : une commune d’ailleurs reste un 404.
      const r = await intervenir(pool, req.admin, req.params.id, { action: 'admin.inviter', cible: email }, async (q, c) => {
        if (!valide) return { statut: 400, corps: { erreur: 'e-mail et nom requis' } };
        const { rows: [d] } = await q.query(
          `SELECT hote, chemin FROM domaine WHERE commune_id = $1 ORDER BY (type = 'propre') DESC, cree_le LIMIT 1`, [c.id],
        );
        if (!d) return { statut: 409, corps: { erreur: 'la commune n’a pas encore d’adresse' } };
        const { rows: [u] } = await q.query(
          `INSERT INTO utilisateur (email, nom) VALUES ($1, $2)
           ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`, [email, nom],
        );
        await q.query(
          `INSERT INTO role_attribution (utilisateur_id, role, territoire_id, commune_id, invite_par)
           VALUES ($1, 'admin_commune', $2, $3, $4) ON CONFLICT DO NOTHING`,
          [u.id, req.admin.territoire_id, c.id, req.admin.utilisateur_id],
        );
        return { statut: 201, corps: { utilisateur_id: u.id }, mail: { commune: c.nom, adresse: `https://${d.hote}${d.chemin}connexion` } };
      });
      if (!r) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (r.mail) {
        const remplacer = (s) => s.replaceAll('{commune}', r.mail.commune).replaceAll('{nom}', nom)
          .replaceAll('{email}', email).replaceAll('{adresse}', r.mail.adresse);
        // Après validation : l’invitation existe même si l’envoi échoue (renvoyable).
        await envoyerMail({ a: email, sujet: remplacer(I.mail_sujet), texte: remplacer(I.mail_texte) })
          .catch((e) => console.error(`invitation : envoi impossible (${e.message})`));
      }
      return r;
    },
  },
  {
    // Publier dans le canal « Territoire » (BF-02, décision 0012) : toujours
    // canal territoire, jamais le fil d’une commune ; sans cible = toutes les communes.
    methode: 'post', chemin: '/api/admin/territoire/publications',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      const b = req.body ?? {};
      const titre = texte(b.titre, 200);
      const corps = texte(b.corps, 20_000);
      const type = b.type === 'evenement' ? 'evenement' : b.type === 'actualite' || b.type === undefined ? 'actualite' : null;
      const communes = b.communes ?? [];
      if (!titre || !corps || !type || !Array.isArray(communes) || communes.length > 100 || !communes.every((x) => UUID.test(x))) {
        return { statut: 400, corps: { erreur: 'titre, corps et communes (identifiants) attendus' } };
      }
      return withContext(pool, contexteTerritoire(req.admin), async (q) => {
        const { rows: [p] } = await q.query(
          `INSERT INTO publication (territoire_id, canal, type, titre, corps, statut, publie_le, auteur_id)
           VALUES ($1, 'territoire', $2, $3, $4, 'publiee', now(), $5) RETURNING id`,
          [req.admin.territoire_id, type, titre, corps, req.admin.utilisateur_id],
        );
        if (communes.length) {
          const { rowCount } = await q.query('SELECT 1 FROM commune WHERE id = ANY($1)', [communes]);
          if (rowCount !== new Set(communes).size) throw Object.assign(new Error('commune hors du territoire'), { statut: 400 });
          await q.query(
            `INSERT INTO publication_cible (publication_id, territoire_id, commune_id)
             SELECT $1, $2, unnest($3::uuid[]) ON CONFLICT DO NOTHING`, [p.id, req.admin.territoire_id, communes],
          );
        }
        return { statut: 201, corps: { id: p.id } };
      }).catch((e) => (e.statut ? { statut: e.statut, corps: { erreur: e.message } } : Promise.reject(e)));
    },
  },
  {
    // Modération (BF-03) : archiver une publication du fil d’une commune.
    methode: 'post', chemin: '/api/admin/territoire/communes/:id/publications/:publication/archiver', ressource: 'commune',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      if (!UUID.test(req.params.publication)) return { statut: 404, corps: { erreur: 'introuvable' } };
      const r = await intervenir(pool, req.admin, req.params.id, { action: 'publication.archiver', cible: req.params.publication }, async (q, c) => {
        const { rowCount } = await q.query(
          `UPDATE publication SET statut = 'archivee' WHERE id = $1 AND commune_id = $2 AND canal = 'commune'`, [req.params.publication, c.id],
        );
        return rowCount ? { statut: 200, corps: { id: req.params.publication, statut: 'archivee' } } : null;
      });
      return r ?? { statut: 404, corps: { erreur: 'introuvable' } };
    },
  },
];
