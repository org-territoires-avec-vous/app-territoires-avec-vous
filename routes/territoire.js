// Console du territoire (BF-01, BF-02, BF-03 ; T08). Routes déclarées dans le
// registre ROUTES_ADMIN (routes/admin.js) : leurs rôles y sont testés.
//
// L’admin du territoire : liste et active les communes, invite leurs admins,
// publie dans le canal « Territoire » (toutes les communes ou une sélection).
// Toute action sur une commune passe par intervenir() : journalisée.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withContext } from '../db/contexte.js';
import { intervenir, journaliser } from '../lib/intervention.js';
import { UUID } from '../lib/acces.js';
import { interroger, ecrireFiche, presenterFiche } from '../lib/preremplissage.js';
import { notifierPublication } from '../lib/push.js';
import { prefixeTerritoire, demanderEnvoi, verifierEnvoi, RefusFichier, USAGES_TERRITOIRE } from '../lib/fichiers.js';
import { lireMedias } from './publications.js';
import { vueGenerale } from '../lib/vue-generale.js';

const I = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'i18n', 'fr.json'), 'utf8')).invitation;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]+$/;
const texte = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null);
const contexteTerritoire = (a) => ({ role: 'admin_territoire', territoire: a.territoire_id, utilisateur: a.utilisateur_id });

const SANS_STOCKAGE = { statut: 503, corps: { erreur: 'stockage des fichiers non configuré' } };
const refusFichier = (e) => (e instanceof RefusFichier ? { statut: e.statut, corps: { erreur: e.message } } : Promise.reject(e));
const HORS_USAGE = { statut: 400, corps: { erreur: `usage refusé pour l’intercommunalité (${USAGES_TERRITOIRE.join(', ')})` } };
const ACTIVABLE = ['importee', 'suspendue'];

// La commune, si elle est du territoire de l’admin (sinon null ⇒ 404).
function lireCommune(pool, admin, id) {
  return withContext(pool, contexteTerritoire(admin), (q) => q.query(
    'SELECT id, territoire_id, code_insee, nom, statut, latitude, longitude, departement FROM commune WHERE id = $1', [id],
  ).then((r) => r.rows[0] ?? null));
}
// Pour le journal : l’état de chaque source, sans le détail des données.
const resume = ({ rapport }) => ({ sources: rapport.map((s) => ({ source: s.source, etat: s.etat })) });

export const ROUTES_TERRITOIRE = [
  {
    // Adresse où les mairies transmettent les signalements qui relèvent de
    // l’intercommunalité (T25). Vide : le bouton des mairies est grisé.
    methode: 'get', chemin: '/api/admin/territoire/email-signalements',
    roles: ['admin_territoire'],
    traiter: (q, req) => q.query('SELECT email_signalements FROM territoire WHERE id = $1', [req.admin.territoire_id])
      .then((r) => ({ email: r.rows[0]?.email_signalements ?? null })),
  },
  {
    methode: 'put', chemin: '/api/admin/territoire/email-signalements',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      const v = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      if (v && (!EMAIL.test(v) || v.length > 254)) return { statut: 400, corps: { erreur: 'adresse e-mail invalide' } };
      return withContext(pool, contexteTerritoire(req.admin), async (q) => {
        await q.query('SELECT app.regler_email_signalements($1)', [v]);
        await journaliser(q, req.admin, null, { action: 'territoire.email_signalements', detail: { email: v || null } });
        return { statut: 200, corps: { email: v || null } };
      });
    },
  },
  {
    // Vue générale du territoire : les chiffres de chaque commune et leurs totaux.
    methode: 'get', chemin: '/api/admin/territoire/tableau',
    roles: ['admin_territoire'],
    traiter: (q) => vueGenerale(q),
  },
  {
    methode: 'get', chemin: '/api/admin/territoire/communes',
    roles: ['admin_territoire'],
    traiter: (q) => q.query(
      `SELECT c.id, c.code_insee, c.nom, c.slug, c.statut, c.population, d.hote, d.chemin
         FROM commune c
         LEFT JOIN LATERAL (SELECT hote, chemin FROM domaine WHERE commune_id = c.id
                             ORDER BY (type = 'propre') DESC, cree_le LIMIT 1) d ON true
        ORDER BY c.nom`,
    )
      .then((r) => ({ lignes: r.rows })),
  },
  {
    // Activer une commune importée (ou suspendue) : elle entre « en arrivée »
    // et devient consultable ; elle passe « active » au terme de l’arrivée (T20).
    methode: 'post', chemin: '/api/admin/territoire/communes/:id/activer', ressource: 'commune',
    roles: ['admin_territoire'],
    executer: async (req, { pool, sourcesFiche }) => {
      const c = await lireCommune(pool, req.admin, req.params.id);
      if (!c) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (!ACTIVABLE.includes(c.statut)) return { statut: 409, corps: { erreur: `commune déjà ${c.statut}` } };
      // Sources interrogées hors transaction ; une source en panne n’empêche rien.
      const resultat = await interroger(sourcesFiche, c);
      const r = await intervenir(pool, req.admin, c.id, { action: 'commune.activer', detail: resume(resultat) }, async (q, cc) => {
        if (!ACTIVABLE.includes(cc.statut)) return { statut: 409, corps: { erreur: `commune déjà ${cc.statut}` } };
        await q.query(`UPDATE commune SET statut = 'en_arrivee' WHERE id = $1`, [cc.id]);
        const { ecrits, rapport } = await ecrireFiche(q, c, resultat);
        return { statut: 200, corps: { id: cc.id, statut: 'en_arrivee', prerempli: ecrits, sources: rapport } };
      });
      return r ?? { statut: 404, corps: { erreur: 'introuvable' } };
    },
  },
  {
    // Relancer le préremplissage (une source était indisponible) : seuls les
    // champs encore « à vérifier » ou vides sont réécrits.
    methode: 'post', chemin: '/api/admin/territoire/communes/:id/preremplir', ressource: 'commune',
    roles: ['admin_territoire'],
    executer: async (req, { pool, sourcesFiche }) => {
      const c = await lireCommune(pool, req.admin, req.params.id);
      if (!c) return { statut: 404, corps: { erreur: 'introuvable' } };
      const resultat = await interroger(sourcesFiche, c);
      const r = await intervenir(pool, req.admin, c.id, { action: 'fiche.preremplir', detail: resume(resultat) }, async (q) => {
        const { ecrits, rapport } = await ecrireFiche(q, c, resultat);
        return { statut: 200, corps: { prerempli: ecrits, sources: rapport } };
      });
      return r ?? { statut: 404, corps: { erreur: 'introuvable' } };
    },
  },
  {
    // La fiche d’une commune du territoire : chaque champ avec sa source et son état.
    methode: 'get', chemin: '/api/admin/territoire/communes/:id/fiche', ressource: 'commune',
    roles: ['admin_territoire'],
    traiter: async (q, req) => {
      const { rows: [c] } = await q.query('SELECT id FROM commune WHERE id = $1', [req.params.id]);
      if (!c) return null;
      const { rows: [f] } = await q.query('SELECT * FROM commune_fiche WHERE commune_id = $1', [c.id]);
      return presenterFiche(f ?? { commune_id: c.id, provenance: {}, sources: [] });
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
    // Photos et vidéo des actualités de l’intercommunalité (décision 0041) :
    // même chemin que les communes (URL présignée, objet relu), rangées sous
    // t/{siren}/territoire/, sans commune.
    methode: 'post', chemin: '/api/admin/territoire/fichiers/envoi',
    roles: ['admin_territoire'],
    executer: async (req, { pool, stockage }) => {
      if (!stockage) return SANS_STOCKAGE;
      if (!USAGES_TERRITOIRE.includes(req.body.usage)) return HORS_USAGE;
      const prefixe = await withContext(pool, contexteTerritoire(req.admin), (q) => prefixeTerritoire(q, req.admin.territoire_id));
      try {
        return { statut: 200, corps: demanderEnvoi(stockage, prefixe, req.body) };
      } catch (e) { return refusFichier(e); }
    },
  },
  {
    methode: 'post', chemin: '/api/admin/territoire/fichiers/confirmer',
    roles: ['admin_territoire'],
    executer: async (req, { pool, stockage }) => {
      if (!stockage) return SANS_STOCKAGE;
      const ctx = contexteTerritoire(req.admin);
      const prefixe = await withContext(pool, ctx, (q) => prefixeTerritoire(q, req.admin.territoire_id));
      let f;
      try {
        f = await verifierEnvoi(stockage, prefixe, req.body.cle);
      } catch (e) { return refusFichier(e); }
      if (!USAGES_TERRITOIRE.includes(f.usage)) return HORS_USAGE;
      const alt = typeof req.body.texte_alt === 'string' ? req.body.texte_alt.trim().slice(0, 300) || null : null;
      return withContext(pool, ctx, async (q) => {
        const { rows: [m] } = await q.query(
          `INSERT INTO media (territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive, texte_alt)
           VALUES ($1, NULL, $2, $3, $4, $5, $6) ON CONFLICT (cle_objet) DO NOTHING RETURNING id`,
          [req.admin.territoire_id, req.body.cle, f.type, f.taille, f.prive, alt],
        );
        return m ? { statut: 201, corps: { id: m.id, ...f } } : { statut: 409, corps: { erreur: 'déjà enregistré' } };
      });
    },
  },
  {
    // Publier dans le canal « Territoire » (BF-02, décision 0012) : toujours
    // canal territoire, jamais le fil d’une commune ; sans cible = toutes les communes.
    // Photos et vidéo comme une commune (décision 0041) : médias de l’intercommunalité seulement.
    methode: 'post', chemin: '/api/admin/territoire/publications',
    roles: ['admin_territoire'],
    executer: async (req, { pool, envoyerPush }) => {
      const b = req.body ?? {};
      const titre = texte(b.titre, 200);
      const corps = texte(b.corps, 20_000);
      const type = b.type === 'evenement' ? 'evenement' : b.type === 'actualite' || b.type === undefined ? 'actualite' : null;
      const communes = b.communes ?? [];
      if (!titre || !corps || !type || !Array.isArray(communes) || communes.length > 100 || !communes.every((x) => UUID.test(x))) {
        return { statut: 400, corps: { erreur: 'titre, corps et communes (identifiants) attendus' } };
      }
      const { photos, video, erreurs } = lireMedias(b);
      // Date et lieu : un événement, ou une actualité « ajoutée aussi à l’agenda ».
      const debut = b.debut ? new Date(b.debut) : null;
      const lieu = typeof b.lieu === 'string' && b.lieu.trim() ? b.lieu.trim().slice(0, 300) : null;
      const agenda = type === 'actualite' && b.agenda === true;
      if (debut && Number.isNaN(debut.getTime())) erreurs.push('date illisible');
      if ((type === 'evenement' || agenda) && !debut) erreurs.push(agenda ? 'une actualité ajoutée à l’agenda a une date' : 'un événement a une date de début');
      if (erreurs.length) return { statut: 400, corps: { erreur: erreurs.join(' ; ') } };
      const r = await withContext(pool, contexteTerritoire(req.admin), async (q) => {
        // Médias publics de l’intercommunalité (sans commune) : ni ceux d’une
        // commune, ni une vidéo glissée parmi les photos.
        const aLui = 'commune_id IS NULL AND territoire_id = $2 AND NOT prive';
        if (photos.length && (await q.query(`SELECT 1 FROM media WHERE id = ANY($1) AND ${aLui} AND type_mime LIKE 'image/%'`, [photos, req.admin.territoire_id])).rowCount !== new Set(photos).size) {
          throw Object.assign(new Error('photo ou vidéo inconnue ou privée'), { statut: 400 });
        }
        if (video && !(await q.query(`SELECT 1 FROM media WHERE id = $1 AND ${aLui} AND type_mime = 'video/mp4'`, [video, req.admin.territoire_id])).rowCount) {
          throw Object.assign(new Error('photo ou vidéo inconnue ou privée'), { statut: 400 });
        }
        const { rows: [p] } = await q.query(
          `INSERT INTO publication (territoire_id, canal, type, titre, corps, statut, publie_le, notifier, auteur_id, photos, video_media, video_accessible, debut, lieu, agenda)
           VALUES ($1, 'territoire', $2, $3, $4, 'publiee', now(), $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
          [req.admin.territoire_id, type, titre, corps, b.notifier === true, req.admin.utilisateur_id, photos, video, video !== null, debut, lieu, agenda],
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
      // Abonnés « Mon territoire » des communes ciblées, après validation.
      if (r.statut === 201 && b.notifier === true) {
        r.corps.notification = await notifierPublication(pool, envoyerPush, {
          id: r.corps.id, canal: 'territoire', territoire_id: req.admin.territoire_id, commune_id: null, titre, corps,
        }).catch((e) => ({ erreur: e.message }));
      }
      return r;
    },
  },
  {
    // Les publications du territoire, avec le nombre de communes ciblées et de relais.
    methode: 'get', chemin: '/api/admin/territoire/publications',
    roles: ['admin_territoire'],
    traiter: (q) => q.query(
      `SELECT p.id, p.type, p.titre, p.statut, p.publie_le, p.notifier,
              (SELECT count(*)::int FROM publication_cible c WHERE c.publication_id = p.id) AS cibles,
              (SELECT count(*)::int FROM publication_relai r WHERE r.publication_id = p.id) AS relais
         FROM publication p WHERE p.canal = 'territoire' ORDER BY p.publie_le DESC NULLS LAST LIMIT 200`,
    ).then((r) => ({ publications: r.rows })),
  },
  {
    methode: 'post', chemin: '/api/admin/territoire/publications/:id/archiver', ressource: 'publication_territoire',
    roles: ['admin_territoire'],
    executer: async (req, { pool }) => {
      if (!UUID.test(req.params.id)) return { statut: 404, corps: { erreur: 'introuvable' } };
      return withContext(pool, contexteTerritoire(req.admin), async (q) => {
        const { rowCount } = await q.query(
          `UPDATE publication SET statut = 'archivee' WHERE id = $1 AND canal = 'territoire' AND territoire_id = $2`,
          [req.params.id, req.admin.territoire_id],
        );
        if (!rowCount) return { statut: 404, corps: { erreur: 'introuvable' } };
        await journaliser(q, req.admin, null, { action: 'publication.archiver', cible: req.params.id });
        return { statut: 200, corps: { id: req.params.id, statut: 'archivee' } };
      });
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
