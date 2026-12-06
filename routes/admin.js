// Routes de la console (T04). Chaque route est DÉCLARÉE dans ROUTES_ADMIN avec
// les rôles autorisés : tests/db/acces.test.js parcourt ce registre et vérifie,
// pour chacune, 401 sans session, 403 pour tout autre rôle, 404 pour une
// ressource d’une autre commune. Une route admin montée hors du registre n’est
// pas testée : ne jamais appeler router.get() directement ici.
import { Router } from 'express';
import { withContext } from '../db/contexte.js';
import { exigerRole, contexteAdmin, UUID } from '../lib/acces.js';
import { importerEpci } from '../lib/referentiel.js';
import { SIREN } from '../lib/geo.js';
import { ROUTES_TERRITOIRE } from './territoire.js';
import { ROUTES_PUBLICATIONS } from './publications.js';
import { ROUTES_SIGNALEMENTS } from './signalements.js';
import { ROUTES_DECHETTERIES } from './dechetteries.js';
import { ROUTES_IDEES } from './idees.js';
import { ROUTES_MEL } from './mel.js';
import { ROUTES_SUPERVISION } from './supervision.js';
import { ROUTES_ARRIVEE } from './arrivee.js';
import { lireRegle } from '../lib/urbanisme.js';
import { ICONES_LIENS, grille, lireGrille, remplacerGrille } from '../lib/accueil.js';
import { journaliser } from '../lib/intervention.js';
import { presenterFiche, validerChamps, CHAMPS, lireSaisie, saisirFiche } from '../lib/preremplissage.js';
import { prefixeCommune, demanderEnvoi, verifierEnvoi, RefusFichier } from '../lib/fichiers.js';

const SANS_STOCKAGE = { statut: 503, corps: { erreur: 'stockage des fichiers non configuré' } };
const refus = (e) => (e instanceof RefusFichier ? { statut: e.statut, corps: { erreur: e.message } } : Promise.reject(e));

export const ROUTES_ADMIN = [
  {
    methode: 'get', chemin: '/api/admin/journal',
    roles: ['admin_commune', 'admin_territoire', 'super_admin'],
    traiter: (q) => q.query(
      `SELECT id, territoire_id, commune_id, utilisateur_id, role, action, intervention, cible, le
         FROM journal_admin ORDER BY le DESC LIMIT 100`,
    ).then((r) => ({ lignes: r.rows })),
  },
  {
    methode: 'get', chemin: '/api/admin/signalements/:id', ressource: 'signalement',
    roles: ['admin_commune', 'admin_territoire'],
    traiter: async (q, req) => {
      const { rows: [s] } = await q.query(
        `SELECT s.id, s.commune_id, s.categorie_id, c.libelle AS categorie, s.description, s.statut, s.cree_le, s.clos_le,
                s.photo_media, s.latitude, s.longitude, s.contact, s.push_abonnement IS NOT NULL AS notifiable
           FROM signalement s JOIN signalement_categorie c ON c.id = s.categorie_id WHERE s.id = $1`,
        [req.params.id],
      );
      // Historique complet pour la mairie (notes internes comprises : elles ne sortent pas d’ici).
      if (s) {
        s.evenements = (await q.query(
          `SELECT statut, reponse, note_interne, auteur_id, le FROM signalement_evenement WHERE signalement_id = $1 ORDER BY le`,
          [s.id],
        )).rows;
      }
      // Lecture d’un espace communal par l’admin du territoire : journalisée (BF-03).
      if (s && req.admin.role === 'admin_territoire') {
        await journaliser(q, req.admin, s.commune_id, { action: 'signalement.lire', cible: s.id, intervention: true });
      }
      return s ?? null;
    },
  },
  {
    // Import du référentiel d’un EPCI (T06) : super-admin seul. Les données
    // officielles ainsi écrites sont verrouillées en base (migration 0004).
    methode: 'post', chemin: '/api/admin/referentiel/epci/:siren',
    roles: ['super_admin'],
    executer: async (req, { pool, recupererEpci }) => {
      if (!SIREN.test(req.params.siren)) return { statut: 400, corps: { erreur: 'SIREN invalide' } };
      let donnees;
      try {
        donnees = await recupererEpci(req.params.siren);
      } catch (e) {
        return { statut: 502, corps: { erreur: 'référentiel indisponible', detail: e.message } };
      }
      // En recette, tout import est fictif (la base refuserait le reste, migration 0015).
      const fictif = req.body.fictif === true || process.env.APP_ENV === 'recette';
      return { statut: 200, corps: await importerEpci(pool, donnees, { utilisateur: req.admin.utilisateur_id, fictif }) };
    },
  },
  {
    methode: 'get', chemin: '/api/admin/territoires',
    roles: ['super_admin'],
    traiter: (q) => q.query('SELECT id, siren, nom, fictif FROM territoire ORDER BY nom')
      .then((r) => ({ lignes: r.rows })),
  },
  {
    // Fiche de sa commune (T10) : chaque champ avec sa source et son état.
    methode: 'get', chemin: '/api/admin/fiche',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      const { rows: [f] } = await q.query('SELECT * FROM commune_fiche WHERE commune_id = $1', [req.admin.commune_id]);
      return presenterFiche(f ?? { commune_id: req.admin.commune_id, provenance: {}, sources: [] });
    },
  },
  {
    // La mairie corrige ou complète sa fiche (adresse, téléphone, e-mail, horaires).
    methode: 'put', chemin: '/api/admin/fiche',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const s = lireSaisie(req.body);
      if (s.erreur) return { statut: 400, corps: { erreur: s.erreur } };
      const a = req.admin;
      return withContext(pool, contexteAdmin(a), async (q) => {
        const fiche = await saisirFiche(q, { id: a.commune_id, territoire_id: a.territoire_id }, s.valeurs);
        await journaliser(q, a, a.commune_id, { action: 'fiche.saisir', detail: { champs: Object.keys(s.valeurs) } });
        return { statut: 200, corps: fiche };
      });
    },
  },
  {
    // La mairie valide des champs préremplis : ils ne sont plus « à vérifier »,
    // et plus jamais écrasés par un préremplissage.
    methode: 'post', chemin: '/api/admin/fiche/valider',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const noms = req.body.champs;
      if (!Array.isArray(noms) || !noms.length || !noms.every((k) => Object.hasOwn(CHAMPS, k))) {
        return { statut: 400, corps: { erreur: 'champs attendus', permis: Object.keys(CHAMPS) } };
      }
      const r = await withContext(pool, contexteAdmin(req.admin), async (q) => {
        const v = await validerChamps(q, req.admin.commune_id, noms);
        if (v?.valides.length) await journaliser(q, req.admin, req.admin.commune_id, { action: 'fiche.valider', detail: { champs: v.valides } });
        return v;
      });
      return r ? { statut: 200, corps: r } : { statut: 409, corps: { erreur: 'aucune fiche préremplie' } };
    },
  },
  {
    // Envoi d’un fichier (T11) : URL présignée de 5 minutes, clé choisie ici.
    methode: 'post', chemin: '/api/admin/fichiers/envoi',
    roles: ['admin_commune'],
    executer: async (req, { pool, stockage }) => {
      if (!stockage) return SANS_STOCKAGE;
      const prefixe = await withContext(pool, contexteAdmin(req.admin), (q) => prefixeCommune(q, req.admin.commune_id));
      try {
        return { statut: 200, corps: demanderEnvoi(stockage, prefixe, req.body) };
      } catch (e) { return refus(e); }
    },
  },
  {
    // Après l’envoi : l’objet est relu ; refusé, il est supprimé ; accepté, il devient un média.
    methode: 'post', chemin: '/api/admin/fichiers/confirmer',
    roles: ['admin_commune'],
    executer: async (req, { pool, stockage }) => {
      if (!stockage) return SANS_STOCKAGE;
      const ctx = contexteAdmin(req.admin);
      const prefixe = await withContext(pool, ctx, (q) => prefixeCommune(q, req.admin.commune_id));
      let f;
      try {
        f = await verifierEnvoi(stockage, prefixe, req.body.cle);
      } catch (e) { return refus(e); }
      const alt = typeof req.body.texte_alt === 'string' ? req.body.texte_alt.trim().slice(0, 300) || null : null;
      return withContext(pool, ctx, async (q) => {
        const { rows: [m] } = await q.query(
          `INSERT INTO media (territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive, texte_alt)
           VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (cle_objet) DO NOTHING RETURNING id`,
          [req.admin.territoire_id, req.admin.commune_id, req.body.cle, f.type, f.taille, f.prive, alt],
        );
        return m ? { statut: 201, corps: { id: m.id, ...f } } : { statut: 409, corps: { erreur: 'déjà enregistré' } };
      });
    },
  },
  {
    // Lecture d’un média : URL présignée (5 min) s’il est privé, adresse publique sinon.
    methode: 'get', chemin: '/api/admin/fichiers/:id/url', ressource: 'media',
    roles: ['admin_commune'],
    executer: async (req, { pool, stockage }) => {
      const m = await withContext(pool, contexteAdmin(req.admin), (q) => q.query(
        'SELECT cle_objet, prive FROM media WHERE id = $1', [req.params.id],
      ).then((r) => r.rows[0]));
      if (!m) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (!stockage) return SANS_STOCKAGE;
      return { statut: 200, corps: { url: m.prive ? stockage.urlLecture(m.cle_objet) : stockage.urlPublique(m.cle_objet), prive: m.prive } };
    },
  },
  {
    // Identité de la commune (T09, BF-20) : nom, logo, photo, couleur de la palette.
    methode: 'get', chemin: '/api/admin/identite',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      const { rows: [i] } = await q.query(
        'SELECT nom_app, nom_court, palette, logo_media, photo_media, icone_media, maj_le FROM commune_identite WHERE commune_id = $1', [req.admin.commune_id],
      );
      const { rows: palettes } = await q.query('SELECT code, libelle, jetons FROM palette_couleur ORDER BY code');
      return { identite: i ?? null, palettes };
    },
  },
  {
    // Seule une couleur de la palette est acceptée (aucune saisie libre) ; logo et
    // photo sont des médias publics de la commune (envoyés avec l’usage « identite »).
    methode: 'put', chemin: '/api/admin/identite',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const b = req.body;
      const nomApp = typeof b.nom_app === 'string' ? b.nom_app.trim() : '';
      const nomCourt = typeof b.nom_court === 'string' ? b.nom_court.trim() : '';
      const medias = [b.logo_media ?? null, b.photo_media ?? null, b.icone_media ?? null];
      if (!nomApp || nomApp.length > 60 || !nomCourt || nomCourt.length > 12 || typeof b.palette !== 'string'
          || !medias.every((m) => m === null || UUID.test(m))) {
        return { statut: 400, corps: { erreur: 'nom_app (60), nom_court (12), palette (code) attendus' } };
      }
      return withContext(pool, contexteAdmin(req.admin), async (q) => {
        const { rowCount: palette } = await q.query('SELECT 1 FROM palette_couleur WHERE code = $1', [b.palette]);
        if (!palette) return { statut: 400, corps: { erreur: 'couleur hors de la palette' } };
        const ids = medias.filter(Boolean);
        if (ids.length) {
          const { rows } = await q.query(
            `SELECT id FROM media WHERE id = ANY($1) AND commune_id = $2 AND NOT prive AND type_mime LIKE 'image/%'`,
            [ids, req.admin.commune_id],
          );
          if (rows.length !== new Set(ids).size) return { statut: 400, corps: { erreur: 'image inconnue ou non publique' } };
        }
        // L’icône d’installation est un PNG (l’iPhone n’en lit pas d’autre).
        if (medias[2] && !(await q.query(`SELECT 1 FROM media WHERE id = $1 AND type_mime = 'image/png'`, [medias[2]])).rowCount) {
          return { statut: 400, corps: { erreur: 'icône : PNG attendu' } };
        }
        await q.query(
          `INSERT INTO commune_identite (commune_id, territoire_id, nom_app, nom_court, palette, logo_media, photo_media, icone_media)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (commune_id) DO UPDATE SET nom_app = EXCLUDED.nom_app, nom_court = EXCLUDED.nom_court,
             palette = EXCLUDED.palette, logo_media = EXCLUDED.logo_media, photo_media = EXCLUDED.photo_media,
             icone_media = EXCLUDED.icone_media, maj_le = now()`,
          [req.admin.commune_id, req.admin.territoire_id, nomApp, nomCourt, b.palette, medias[0], medias[1], medias[2]],
        );
        await journaliser(q, req.admin, req.admin.commune_id, { action: 'identite.modifier', detail: { palette: b.palette } });
        return { statut: 200, corps: { nom_app: nomApp, nom_court: nomCourt, palette: b.palette, logo_media: medias[0], photo_media: medias[1], icone_media: medias[2] } };
      });
    },
  },
  {
    // Grille d’accueil (T12) : par défaut celle du référentiel, sinon celle de la commune.
    methode: 'get', chemin: '/api/admin/accueil',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      const g = await grille(q, req.admin.commune_id);
      // Modules déjà présents ailleurs sur l’accueil (météo, déchets, « Je participe ») : non proposés.
      const { rows: modules } = await q.query('SELECT code, libelle, icone FROM module WHERE ancre IS NOT NULL AND ajoutable ORDER BY ordre_defaut NULLS LAST, code');
      return { ...g, modules, icones_liens: ICONES_LIENS };
    },
  },
  {
    // Réordonner, masquer, ajouter : la liste envoyée, dans l’ordre, remplace la grille.
    methode: 'put', chemin: '/api/admin/accueil',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const { rows } = await q.query('SELECT code FROM module WHERE ancre IS NOT NULL');
      const g = lireGrille(req.body.tuiles, new Set(rows.map((r) => r.code)));
      if (g.erreur) return { statut: 400, corps: { erreur: g.erreur } };
      // Logo d’un lien : une image publique de la commune (la RLS cache les autres).
      const images = [...new Set(g.tuiles.map((t) => t.image_media).filter(Boolean))];
      if (images.length) {
        const { rowCount } = await q.query(`SELECT 1 FROM media WHERE id = ANY($1) AND commune_id = $2 AND NOT prive AND type_mime LIKE 'image/%'`, [images, req.admin.commune_id]);
        if (rowCount !== images.length) return { statut: 400, corps: { erreur: 'logo inconnu ou privé' } };
      }
      await remplacerGrille(q, req.admin, g.tuiles);
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'accueil.modifier', detail: { tuiles: g.tuiles.length } });
      return { statut: 200, corps: await grille(q, req.admin.commune_id) };
    }),
  },
  {
    // Règles du PLU par zone (T17, décision 0013) : super-admin seul (la base
    // refuse toute autre écriture). Une nouvelle approbation ajoute une version.
    methode: 'post', chemin: '/api/admin/plateforme/plu',
    roles: ['super_admin'],
    executer: async (req, { pool }) => {
      const l = lireRegle(req.body);
      if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
      const r = l.regle;
      return withContext(pool, contexteAdmin(req.admin), async (q) => {
        const { rows: [c] } = await q.query('SELECT territoire_id FROM commune WHERE id = $1', [r.commune_id]);
        if (!c) return { statut: 404, corps: { erreur: 'commune inconnue' } };
        await q.query(
          `INSERT INTO plu_regle (territoire_id, commune_id, zone, regles, document_url, approuve_le) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (commune_id, zone, approuve_le) DO UPDATE SET regles = EXCLUDED.regles, document_url = EXCLUDED.document_url`,
          [c.territoire_id, r.commune_id, r.zone, JSON.stringify(r.regles), r.document_url, r.approuve_le],
        );
        await journaliser(q, req.admin, r.commune_id, { action: 'plu.regle', detail: { zone: r.zone, approuve_le: r.approuve_le } });
        return { statut: 200, corps: { zone: r.zone, approuve_le: r.approuve_le } };
      });
    },
  },
  ...ROUTES_PUBLICATIONS,
  ...ROUTES_SIGNALEMENTS,
  ...ROUTES_DECHETTERIES,
  ...ROUTES_IDEES,
  ...ROUTES_MEL,
  ...ROUTES_SUPERVISION,
  ...ROUTES_ARRIVEE,
  ...ROUTES_TERRITOIRE,
];

// Deux formes de route : traiter(q, req) s’exécute dans le contexte RLS de
// l’admin ; executer(req, outils) gère ses propres transactions (import…) et
// renvoie { statut, corps }.
export function routesAdmin(obtenirPool, dependances) {
  const router = Router();
  for (const r of ROUTES_ADMIN) {
    router[r.methode](r.chemin, exigerRole(...r.roles), async (req, res, next) => {
      try {
        if (req.params.id !== undefined && !UUID.test(req.params.id)) return res.status(404).json({ erreur: 'introuvable' });
        if (req.body === undefined) req.body = {};
        if (r.executer) {
          const { statut, corps } = await r.executer(req, { pool: obtenirPool(), ...dependances });
          return res.status(statut).json(corps);
        }
        const corps = await withContext(obtenirPool(), contexteAdmin(req.admin), (q) => r.traiter(q, req));
        if (corps === null) return res.status(404).json({ erreur: 'introuvable' });
        res.json(corps);
      } catch (e) {
        next(e);
      }
    });
  }
  return router;
}
