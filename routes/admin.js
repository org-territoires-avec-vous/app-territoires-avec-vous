// Routes de la console (T04). Chaque route est DÉCLARÉE dans ROUTES_ADMIN avec
// les rôles autorisés : tests/db/acces.test.js parcourt ce registre et vérifie,
// pour chacune, 401 sans session, 403 pour tout autre rôle, 404 pour une
// ressource d’une autre commune. Une route admin montée hors du registre n’est
// pas testée : ne jamais appeler router.get() directement ici.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Router } from 'express';
import { avantContexte, withContext } from '../db/contexte.js';
import { exigerRole, contexteAdmin, UUID } from '../lib/acces.js';
import { importerEpci } from '../lib/referentiel.js';
import { SIREN } from '../lib/geo.js';
import { ROUTES_TERRITOIRE } from './territoire.js';
import { ROUTES_SERVICES } from './services.js';
import { ROUTES_MARCHES } from './marches.js';
import { ROUTES_OBJETS_TROUVES } from './objets-trouves.js';
import { ROUTES_CARBURANTS } from './carburants.js';
import { ROUTES_SORTIES } from './sorties.js';
import { ROUTES_TRANSPORTS } from './transports.js';
import { ROUTES_ANNUAIRE } from './annuaire.js';
import { ROUTES_CONSEIL } from './conseil.js';
import { ROUTES_MEL_TERRITOIRE } from './mel-territoire.js';
import { ROUTES_PUBLICATIONS } from './publications.js';
import { ROUTES_SIGNALEMENTS } from './signalements.js';
import { ROUTES_DECHETTERIES } from './dechetteries.js';
import { ROUTES_IDEES } from './idees.js';
import { ROUTES_NOTIFICATIONS } from './notifications.js';
import { ROUTES_MEL } from './mel.js';
import { ROUTES_SUPERVISION } from './supervision.js';
import { ROUTES_ARRIVEE } from './arrivee.js';
import { ROUTES_CONTRAT } from './contrat.js';
import { lireRegle } from '../lib/urbanisme.js';
import { ICONES_LIENS, grille, grilleComplete, lireGrille, modulesParDefaut, remplacerGrille } from '../lib/accueil.js';
import { P, RUBRIQUES } from '../lib/pages.js';
import { journaliser } from '../lib/intervention.js';
import { empreinte, nouveauJeton } from '../lib/session.js';
import { presenterFiche, validerChamps, CHAMPS, lireSaisie, saisirFiche } from '../lib/preremplissage.js';
import { prefixeCommune, demanderEnvoi, verifierEnvoi, RefusFichier } from '../lib/fichiers.js';

const INVITATION = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'i18n', 'fr.json'), 'utf8')).invitation;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]+$/;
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
                s.photo_media, s.latitude, s.longitude, s.contact, s.push_abonnement IS NOT NULL AS notifiable,
                CASE WHEN s.commune_origine_id <> s.commune_id THEN o.nom END AS origine
           FROM signalement s JOIN signalement_categorie c ON c.id = s.categorie_id
           LEFT JOIN commune o ON o.id = s.commune_origine_id WHERE s.id = $1`,
        [req.params.id],
      );
      // Historique complet pour la mairie (notes internes comprises : elles ne sortent pas d’ici).
      if (s) {
        s.evenements = (await q.query(
          `SELECT statut, reponse, note_interne, auteur_id, le, transmis_a FROM signalement_evenement WHERE signalement_id = $1 ORDER BY le`,
          [s.id],
        )).rows;
        // Pour le bouton « Transmettre à … » (T25) : sans adresse, il est grisé.
        const { rows: [t] } = await q.query('SELECT nom, email_signalements FROM territoire WHERE id = (SELECT territoire_id FROM signalement WHERE id = $1)', [s.id]);
        s.intercommunalite = { nom: t?.nom ?? null, email: t?.email_signalements ?? null };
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
    // Avec ce qu’il faut pour ouvrir un territoire : communes, adresses, admins.
    traiter: (q) => q.query(
      `SELECT t.id, t.siren, t.nom, t.fictif,
              (SELECT count(*)::int FROM commune c WHERE c.territoire_id = t.id) AS communes,
              (SELECT count(DISTINCT d.commune_id)::int FROM domaine d WHERE d.territoire_id = t.id AND d.commune_id IS NOT NULL) AS adresses,
              (SELECT coalesce(array_agg(u.email ORDER BY u.email), '{}') FROM role_attribution r JOIN utilisateur u ON u.id = r.utilisateur_id
                WHERE r.territoire_id = t.id AND r.role = 'admin_territoire') AS admins
         FROM territoire t ORDER BY t.nom`,
    ).then((r) => ({ lignes: r.rows })),
  },
  {
    // Adresses provisoires (décision 0019) : <hôte de la plateforme>/<slug>/
    // pour chaque commune du territoire qui n’en a pas encore — comme la recette.
    methode: 'post', chemin: '/api/admin/plateforme/territoires/adresses',
    roles: ['super_admin'],
    executer: async (req, { pool, hotePlateforme }) => {
      const t = String(req.body.territoire_id ?? '');
      if (!UUID.test(t)) return { statut: 400, corps: { erreur: 'territoire attendu' } };
      if (!hotePlateforme) return { statut: 409, corps: { erreur: 'hôte de la plateforme non configuré (PLATFORM_ADMIN_HOST)' } };
      return withContext(pool, contexteAdmin(req.admin), async (q) => {
        const { rows: [x] } = await q.query('SELECT id FROM territoire WHERE id = $1', [t]);
        if (!x) return { statut: 404, corps: { erreur: 'territoire inconnu' } };
        const { rowCount } = await q.query(
          `INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type)
           SELECT $1, '/' || c.slug || '/', c.territoire_id, c.id, 'provisoire' FROM commune c
            WHERE c.territoire_id = $2 AND NOT EXISTS (SELECT 1 FROM domaine d WHERE d.commune_id = c.id)
           ON CONFLICT DO NOTHING`, [hotePlateforme.toLowerCase(), t],
        );
        await journaliser(q, req.admin, null, { action: 'territoire.adresses', cible: t, detail: { creees: rowCount } });
        return { statut: 200, corps: { creees: rowCount } };
      });
    },
  },
  {
    // Inviter l’admin d’un territoire : compte créé s’il n’existe pas, rôle
    // admin_territoire ; il se connecte sur l’adresse d’une commune du territoire.
    methode: 'post', chemin: '/api/admin/plateforme/territoires/admins',
    roles: ['super_admin'],
    executer: async (req, { pool, envoyerMail }) => {
      const t = String(req.body.territoire_id ?? '');
      const email = String(req.body.email ?? '').trim().toLowerCase();
      const nom = String(req.body.nom ?? '').trim().slice(0, 200);
      if (!UUID.test(t) || !EMAIL.test(email) || email.length > 254 || !nom) return { statut: 400, corps: { erreur: 'territoire, e-mail et nom requis' } };
      const r = await withContext(pool, contexteAdmin(req.admin), async (q) => {
        const { rows: [x] } = await q.query('SELECT id, nom FROM territoire WHERE id = $1', [t]);
        if (!x) return { statut: 404, corps: { erreur: 'territoire inconnu' } };
        const { rows: [d] } = await q.query(
          `SELECT hote, chemin FROM domaine WHERE territoire_id = $1 AND commune_id IS NOT NULL ORDER BY (type = 'propre') DESC, cree_le LIMIT 1`, [t],
        );
        if (!d) return { statut: 409, corps: { erreur: 'aucune commune du territoire n’a d’adresse : créez d’abord les adresses' } };
        const { rows: [u] } = await q.query(
          `INSERT INTO utilisateur (email, nom) VALUES ($1, $2)
           ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email RETURNING id`, [email, nom],
        );
        await q.query(
          `INSERT INTO role_attribution (utilisateur_id, role, territoire_id, invite_par)
           VALUES ($1, 'admin_territoire', $2, $3) ON CONFLICT DO NOTHING`, [u.id, t, req.admin.utilisateur_id],
        );
        await journaliser(q, req.admin, null, { action: 'territoire.admin.inviter', cible: email, detail: { territoire_id: t } });
        return { statut: 201, corps: { utilisateur_id: u.id }, mail: { territoire: x.nom, adresse: `https://${d.hote}${d.chemin}connexion` } };
      });
      if (r.mail) {
        const remplacer = (s) => s.replaceAll('{territoire}', r.mail.territoire).replaceAll('{nom}', nom)
          .replaceAll('{email}', email).replaceAll('{adresse}', r.mail.adresse);
        // Après validation : l’invitation existe même si l’envoi échoue (renvoyable).
        await envoyerMail({ a: email, sujet: remplacer(INVITATION.territoire_sujet), texte: remplacer(INVITATION.territoire_texte) })
          .catch((e) => console.error(`invitation du territoire : envoi impossible (${e.message})`));
      }
      return { statut: r.statut, corps: r.corps };
    },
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
      const g = await grilleComplete(q, req.admin.commune_id);
      return { ...g, categories: RUBRIQUES.map((code) => ({ code, libelle: P.rubriques[code] })), icones_liens: ICONES_LIENS };
    },
  },
  {
    // Réordonner (catégories et tuiles), masquer, ajouter un lien : la liste envoyée, dans l’ordre, remplace la grille.
    methode: 'put', chemin: '/api/admin/accueil',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const { rows } = await q.query('SELECT code, rubrique FROM module WHERE ancre IS NOT NULL');
      const g = lireGrille(req.body.tuiles, new Map(rows.map((r) => [r.code, r.rubrique])), await modulesParDefaut(q));
      if (g.erreur) return { statut: 400, corps: { erreur: g.erreur } };
      // Logo d’un lien : une image publique de la commune (la RLS cache les autres).
      const images = [...new Set(g.tuiles.map((t) => t.image_media).filter(Boolean))];
      if (images.length) {
        const { rowCount } = await q.query(`SELECT 1 FROM media WHERE id = ANY($1) AND commune_id = $2 AND NOT prive AND type_mime LIKE 'image/%'`, [images, req.admin.commune_id]);
        if (rowCount !== images.length) return { statut: 400, corps: { erreur: 'logo inconnu ou privé' } };
      }
      await remplacerGrille(q, req.admin, g.tuiles);
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'accueil.modifier', detail: { tuiles: g.tuiles.length } });
      return { statut: 200, corps: await grilleComplete(q, req.admin.commune_id) };
    }),
  },
  {
    // Les communes de tous les territoires, pour les écrans du super-admin
    // (règles du PLU) : le super-admin lit tout (RLS), il ne voit que ceci.
    methode: 'get', chemin: '/api/admin/plateforme/communes',
    roles: ['super_admin'],
    traiter: async (q) => ({
      communes: (await q.query(
        `SELECT c.id, c.nom, c.code_insee, c.statut, t.nom AS territoire
           FROM commune c JOIN territoire t ON t.id = c.territoire_id ORDER BY t.nom, c.nom`,
      )).rows,
    }),
  },
  {
    // Consoles des mairies (décision 0071) : chaque commune, son état de mise
    // en place (adresse, admins, dernière connexion) et de quoi ouvrir sa console.
    methode: 'get', chemin: '/api/admin/plateforme/mairies',
    roles: ['super_admin'],
    traiter: async (q) => ({
      communes: (await q.query(
        `SELECT c.id, c.nom, c.statut, t.nom AS territoire,
                EXISTS (SELECT 1 FROM domaine d WHERE d.commune_id = c.id) AS adresse,
                (SELECT coalesce(array_agg(u.email ORDER BY u.email), '{}') FROM role_attribution r JOIN utilisateur u ON u.id = r.utilisateur_id
                  WHERE r.commune_id = c.id AND r.role = 'admin_commune' AND u.actif) AS admins,
                (SELECT max(u.vu_le) FROM role_attribution r JOIN utilisateur u ON u.id = r.utilisateur_id
                  WHERE r.commune_id = c.id AND r.role = 'admin_commune' AND u.actif) AS admin_vu_le
           FROM commune c JOIN territoire t ON t.id = c.territoire_id ORDER BY t.nom, c.nom`,
      )).rows,
    }),
  },
  {
    // Ouvrir la console d’une mairie depuis la plateforme : un lien de connexion
    // (15 min, usage unique) à son adresse, sans e-mail — la session super-admin
    // de la plateforme le prouve (app.passage_console). Journalisé.
    methode: 'post', chemin: '/api/admin/plateforme/mairies/console',
    roles: ['super_admin'],
    executer: async (req, { pool }) => {
      const commune = String(req.body.commune_id ?? '');
      if (!UUID.test(commune)) return { statut: 400, corps: { erreur: 'commune attendue' } };
      if (!req.adresse.plateforme || !req.jetonSession) return { statut: 403, corps: { erreur: 'depuis la plateforme seulement' } };
      const jeton = nouveauJeton();
      const d = await avantContexte(pool, (q) => q.query('SELECT hote, chemin FROM app.passage_console($1, $2, $3, $4)',
        [empreinte(req.jetonSession), req.adresse.cle, commune, empreinte(jeton)]).then((r) => r.rows[0]));
      if (!d) return { statut: 404, corps: { erreur: 'commune sans adresse servie' } };
      await withContext(pool, contexteAdmin(req.admin), (q) => journaliser(q, req.admin, null, { action: 'mairie.console', cible: commune }));
      return { statut: 200, corps: { url: `${req.protocol}://${d.hote}${d.chemin}connexion/lien?jeton=${jeton}` } };
    },
  },
  {
    // Règles du PLU saisies pour une commune : la version en vigueur de chaque
    // zone (la plus récemment approuvée), et le nombre de versions gardées.
    methode: 'get', chemin: '/api/admin/plateforme/plu',
    roles: ['super_admin'],
    traiter: async (q, req) => {
      const commune = String(req.query.commune ?? '');
      if (!commune) return { zones: [] };
      if (!UUID.test(commune)) return null;
      const { rows: [c] } = await q.query('SELECT id FROM commune WHERE id = $1', [commune]);
      if (!c) return null;
      const { rows } = await q.query(
        `SELECT DISTINCT ON (zone) zone, regles, document_url, approuve_le::text,
                count(*) OVER (PARTITION BY zone)::int AS versions
           FROM plu_regle WHERE commune_id = $1 ORDER BY zone, approuve_le DESC`, [commune]);
      return { zones: rows };
    },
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
  ...ROUTES_NOTIFICATIONS,
  ...ROUTES_MEL,
  ...ROUTES_SUPERVISION,
  ...ROUTES_ARRIVEE,
  ...ROUTES_CONTRAT,
  ...ROUTES_TERRITOIRE,
  ...ROUTES_SERVICES,
  ...ROUTES_MARCHES,
  ...ROUTES_OBJETS_TROUVES,
  ...ROUTES_MEL_TERRITOIRE,
  ...ROUTES_CARBURANTS,
  ...ROUTES_SORTIES,
  ...ROUTES_TRANSPORTS,
  ...ROUTES_ANNUAIRE,
  ...ROUTES_CONSEIL,
];

// Deux formes de route : traiter(q, req) s’exécute dans le contexte RLS de
// l’admin ; executer(req, outils) gère ses propres transactions (import…) et
// renvoie { statut, corps }, ou { statut, fichier } pour un téléchargement.
export function routesAdmin(obtenirPool, dependances) {
  const router = Router();
  for (const r of ROUTES_ADMIN) {
    router[r.methode](r.chemin, exigerRole(...r.roles), async (req, res, next) => {
      try {
        if (req.params.id !== undefined && !UUID.test(req.params.id)) return res.status(404).json({ erreur: 'introuvable' });
        if (req.body === undefined) req.body = {};
        if (r.executer) {
          const { statut, corps, fichier } = await r.executer(req, { pool: obtenirPool(), ...dependances });
          if (fichier) {
            return res.status(statut).type(fichier.type).set('Cache-Control', 'no-store')
              .set('Content-Disposition', `attachment; filename="${fichier.nom}"`).send(fichier.contenu);
          }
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
