// Actualités et agenda de la commune, côté mairie (BF-10, BF-06 ; T13).
// Routes déclarées dans le registre ROUTES_ADMIN (testées par rôle).
import { withContext } from '../db/contexte.js';
import { contexteAdmin, UUID } from '../lib/acces.js';
import { journaliser } from '../lib/intervention.js';
import { notifierPublication } from '../lib/push.js';
import { importerAgenda } from '../lib/agenda.js';
import { importerOpenAgenda, lireIdentifiant } from '../lib/openagenda.js';
import { AUCUNE, CODE_BSS, CODE_HYDRO } from '../lib/eau-stations.js';

const texte = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null);
const date = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

// Photos (10 au plus) et vidéo d’une publication, commune ou intercommunalité
// (décision 0041) : une seule vidéo, et jamais sans l’engagement d’accessibilité.
export function lireMedias(b) {
  const photos = b.photos ?? [];
  const video = b.video ?? null;
  const erreurs = [];
  if (!Array.isArray(photos) || photos.length > 10 || !photos.every((x) => UUID.test(x))) erreurs.push('photos : identifiants de médias');
  if (video !== null && !UUID.test(String(video))) erreurs.push('vidéo : identifiant de média');
  if (video !== null && b.video_accessible !== true) erreurs.push('vidéo : engagement d’accessibilité requis (sous-titres incrustés, l’essentiel dit à l’oral)');
  return { photos, video, erreurs };
}

// Valide une publication. Statut : brouillon, programmée (publie_le futur) ou publiée.
export function lirePublication(b) {
  const titre = texte(b.titre, 200);
  const corps = texte(b.corps, 20_000);
  const type = b.type === undefined ? 'actualite' : ['actualite', 'evenement'].includes(b.type) ? b.type : null;
  const debut = date(b.debut); const fin = date(b.fin); const publieLe = date(b.publie_le);
  const lieu = b.lieu === undefined || b.lieu === null ? null : texte(b.lieu, 300);
  const { photos, video, erreurs } = lireMedias(b);
  if (!titre || !corps || !type) erreurs.push('titre, corps et type attendus');
  if ([debut, fin, publieLe].includes(undefined)) erreurs.push('date illisible');
  if (type === 'evenement' && !debut) erreurs.push('un événement a une date de début');
  // Une actualité « ajoutée aussi à l’agenda » (comme MAT) y entre à sa date.
  const agenda = type === 'actualite' && b.agenda === true;
  if (agenda && !debut) erreurs.push('une actualité ajoutée à l’agenda a une date');
  if (debut && fin && fin < debut) erreurs.push('la fin précède le début');
  if (b.lieu && !lieu) erreurs.push('lieu trop long');
  if (erreurs.length) return { erreur: erreurs.join(' ; ') };
  const statut = b.brouillon === true ? 'brouillon' : publieLe && publieLe > new Date() ? 'programmee' : 'publiee';
  return {
    titre, corps, type, debut, fin, lieu, photos, video, statut, agenda,
    publie_le: statut === 'brouillon' ? null : statut === 'programmee' ? publieLe : new Date(),
    notifier: b.notifier === true,
  };
}

// Après validation de la transaction : la notification ne part que si la publication existe.
async function notifierSiPublie(pool, envoyerPush, p) {
  if (p.statut !== 'publiee' || !p.notifier) return null;
  return notifierPublication(pool, envoyerPush, p).catch((e) => ({ erreur: e.message }));
}

export const ROUTES_PUBLICATIONS = [
  {
    // Le fil de la commune (tous statuts) et les publications du territoire, à relayer.
    methode: 'get', chemin: '/api/admin/publications',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      const { rows: commune } = await q.query(
        `SELECT id, type, titre, statut, debut, fin, publie_le, notifier, source_ical IS NOT NULL AS importe
           FROM publication WHERE commune_id = $1 ORDER BY coalesce(publie_le, cree_le) DESC LIMIT 200`, [req.admin.commune_id],
      );
      const { rows: territoire } = await q.query(
        `SELECT p.id, p.type, p.titre, p.publie_le,
                EXISTS (SELECT 1 FROM publication_relai r WHERE r.publication_id = p.id AND r.commune_id = $1) AS relaye
           FROM publication p WHERE p.canal = 'territoire' AND p.statut = 'publiee' ORDER BY p.publie_le DESC LIMIT 50`,
        [req.admin.commune_id],
      );
      return { commune, territoire };
    },
  },
  {
    methode: 'post', chemin: '/api/admin/publications',
    roles: ['admin_commune'],
    executer: async (req, { pool, envoyerPush }) => {
      const p = lirePublication(req.body);
      if (p.erreur) return { statut: 400, corps: { erreur: p.erreur } };
      const a = req.admin;
      const cree = await withContext(pool, contexteAdmin(a), async (q) => {
        if (p.photos.length) {
          const { rowCount } = await q.query(`SELECT 1 FROM media WHERE id = ANY($1) AND NOT prive AND type_mime LIKE 'image/%'`, [p.photos]);
          if (rowCount !== new Set(p.photos).size) return null;
        }
        if (p.video) {
          const { rowCount } = await q.query(`SELECT 1 FROM media WHERE id = $1 AND NOT prive AND type_mime = 'video/mp4'`, [p.video]);
          if (!rowCount) return null;
        }
        const { rows: [r] } = await q.query(
          `INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, debut, fin, lieu, photos, statut, publie_le, notifier, auteur_id,
                                    video_media, video_accessible, agenda)
           VALUES ($1, $2, 'commune', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
          [a.territoire_id, a.commune_id, p.type, p.titre, p.corps, p.debut, p.fin, p.lieu, p.photos, p.statut, p.publie_le, p.notifier, a.utilisateur_id,
            p.video, p.video !== null, p.agenda],
        );
        await journaliser(q, a, a.commune_id, { action: 'publication.creer', cible: r.id, detail: { statut: p.statut } });
        return r;
      });
      if (!cree) return { statut: 400, corps: { erreur: 'photo ou vidéo inconnue ou privée' } };
      const notification = await notifierSiPublie(pool, envoyerPush, {
        ...p, id: cree.id, canal: 'commune', territoire_id: a.territoire_id, commune_id: a.commune_id,
      });
      return { statut: 201, corps: { id: cree.id, statut: p.statut, publie_le: p.publie_le, notification } };
    },
  },
  {
    methode: 'post', chemin: '/api/admin/publications/:id/archiver', ressource: 'publication',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => withContext(pool, contexteAdmin(req.admin), async (q) => {
      const { rows: [p] } = await q.query(
        `SELECT id, source_ical IS NOT NULL AS importe FROM publication WHERE id = $1 AND canal = 'commune'`, [req.params.id],
      );
      if (!p) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (p.importe) return { statut: 409, corps: { erreur: 'événement importé d’un agenda (iCal ou OpenAgenda) : non modifiable' } };
      await q.query(`UPDATE publication SET statut = 'archivee' WHERE id = $1`, [p.id]);
      await journaliser(q, req.admin, req.admin.commune_id, { action: 'publication.archiver', cible: p.id });
      return { statut: 200, corps: { id: p.id, statut: 'archivee' } };
    }),
  },
  {
    // Relayer (ou non) une publication du territoire dans le fil de la commune :
    // un lien, jamais une copie (décision 0012).
    methode: 'post', chemin: '/api/admin/relais',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const { publication, relayer = true } = req.body;
      if (!UUID.test(String(publication)) || typeof relayer !== 'boolean') return { statut: 400, corps: { erreur: 'publication attendue' } };
      const a = req.admin;
      return withContext(pool, contexteAdmin(a), async (q) => {
        const { rowCount } = await q.query(`SELECT 1 FROM publication WHERE id = $1 AND canal = 'territoire' AND statut = 'publiee'`, [publication]);
        if (!rowCount) return { statut: 404, corps: { erreur: 'introuvable' } };
        if (relayer) {
          await q.query(
            `INSERT INTO publication_relai (publication_id, territoire_id, commune_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
            [publication, a.territoire_id, a.commune_id],
          );
        } else {
          await q.query('DELETE FROM publication_relai WHERE publication_id = $1 AND commune_id = $2', [publication, a.commune_id]);
        }
        await journaliser(q, a, a.commune_id, { action: relayer ? 'relais.ajouter' : 'relais.retirer', cible: publication });
        return { statut: 200, corps: { publication, relaye: relayer } };
      });
    },
  },
  {
    methode: 'get', chemin: '/api/admin/preferences',
    roles: ['admin_commune'],
    traiter: async (q, req) => {
      const { rows: [p] } = await q.query(
        `SELECT bandeau_territoire, agenda_ical_url, agenda_ical_le, agenda_ical_etat, agenda_openagenda, agenda_openagenda_le, agenda_openagenda_etat,
                dechetterie_defaut, rayon_evenements_km, station_hydro, station_nappe FROM commune_preference WHERE commune_id = $1`, [req.admin.commune_id],
      );
      // Déchetteries du territoire, pour choisir celle par défaut (décision 0047).
      const { rows: dechetteries } = await q.query('SELECT id, nom FROM dechetterie WHERE actif ORDER BY nom');
      return { ...(p ?? { bandeau_territoire: true, agenda_ical_url: null, agenda_ical_le: null, agenda_ical_etat: null, agenda_openagenda: null, agenda_openagenda_le: null, agenda_openagenda_etat: null, dechetterie_defaut: null, rayon_evenements_km: 15, station_hydro: null, station_nappe: null }), dechetteries };
    },
  },
  {
    // Le bandeau du territoire sur l’accueil : au choix de la mairie (BF-06).
    // L’agenda iCal (lecture seule, pendant la transition).
    methode: 'put', chemin: '/api/admin/preferences',
    roles: ['admin_commune'],
    executer: async (req, { pool }) => {
      const b = req.body;
      const bandeau = b.bandeau_territoire;
      const ical = b.agenda_ical_url;
      const dech = b.dechetterie_defaut;
      const rayon = b.rayon_evenements_km;
      // Stations de la carte « Eau » (décision 0069) : null = automatique, « aucune » = masquée.
      const station = (v, motif) => v === undefined || v === null || v === AUCUNE || (typeof v === 'string' && motif.test(v));
      if (!station(b.station_hydro, CODE_HYDRO) || !station(b.station_nappe, CODE_BSS)) {
        return { statut: 400, corps: { erreur: 'station_hydro / station_nappe : code de station, « aucune » ou null attendu' } };
      }
      // Agenda OpenAgenda (décision 0066) : identifiant, ou adresse qui le contient ; null pour le retirer.
      const oa = b.agenda_openagenda === undefined ? null : lireIdentifiant(b.agenda_openagenda);
      if (oa?.erreur) return { statut: 400, corps: { erreur: oa.erreur } };
      // Rayon de « Autour de nous » dans l’agenda du territoire (décision 0054).
      if (rayon !== undefined && !(Number.isInteger(rayon) && rayon >= 1 && rayon <= 100)) {
        return { statut: 400, corps: { erreur: 'rayon_evenements_km : entier de 1 à 100 attendu' } };
      }
      if (dech !== undefined && dech !== null && !(typeof dech === 'string' && /^[0-9a-f-]{36}$/i.test(dech))) {
        return { statut: 400, corps: { erreur: 'dechetterie_defaut : identifiant ou null attendu' } };
      }
      if ((bandeau !== undefined && typeof bandeau !== 'boolean')
          || (ical !== undefined && ical !== null && !(typeof ical === 'string' && /^https:\/\/\S{1,500}$/.test(ical)))) {
        return { statut: 400, corps: { erreur: 'bandeau_territoire (oui/non), agenda_ical_url (https) attendus' } };
      }
      const a = req.admin;
      return withContext(pool, contexteAdmin(a), async (q) => {
        // La RLS ne montre que les déchetteries du territoire : une autre est « inconnue ».
        if (dech && !(await q.query('SELECT 1 FROM dechetterie WHERE id = $1 AND actif', [dech])).rows.length) {
          return { statut: 400, corps: { erreur: 'déchetterie inconnue sur ce territoire' } };
        }
        await q.query(
          'INSERT INTO commune_preference (commune_id, territoire_id) VALUES ($1, $2) ON CONFLICT (commune_id) DO NOTHING',
          [a.commune_id, a.territoire_id],
        );
        const { rows: [p] } = await q.query(
          `UPDATE commune_preference SET
             bandeau_territoire = CASE WHEN $2::boolean IS NULL THEN bandeau_territoire ELSE $2 END,
             agenda_ical_url = CASE WHEN $3 THEN $4 ELSE agenda_ical_url END,
             dechetterie_defaut = CASE WHEN $5 THEN $6::uuid ELSE dechetterie_defaut END,
             rayon_evenements_km = coalesce($7::smallint, rayon_evenements_km),
             agenda_openagenda = CASE WHEN $8 THEN $9 ELSE agenda_openagenda END,
             agenda_openagenda_etat = CASE WHEN $8 AND agenda_openagenda IS DISTINCT FROM $9 THEN NULL ELSE agenda_openagenda_etat END,
             agenda_openagenda_le = CASE WHEN $8 AND agenda_openagenda IS DISTINCT FROM $9 THEN NULL ELSE agenda_openagenda_le END,
             station_hydro = CASE WHEN $10 THEN $11 ELSE station_hydro END,
             station_nappe = CASE WHEN $12 THEN $13 ELSE station_nappe END
           WHERE commune_id = $1 RETURNING bandeau_territoire, agenda_ical_url, agenda_ical_le, agenda_ical_etat,
             agenda_openagenda, agenda_openagenda_le, agenda_openagenda_etat, dechetterie_defaut, rayon_evenements_km, station_hydro, station_nappe`,
          [a.commune_id, bandeau ?? null, ical !== undefined, ical ?? null, dech !== undefined, dech ?? null, rayon ?? null, oa !== null, oa?.agenda ?? null,
            b.station_hydro !== undefined, b.station_hydro ?? null, b.station_nappe !== undefined, b.station_nappe ?? null],
        );
        await journaliser(q, a, a.commune_id, { action: 'preferences.modifier', detail: { bandeau_territoire: p.bandeau_territoire, rayon_evenements_km: p.rayon_evenements_km, station_hydro: p.station_hydro, station_nappe: p.station_nappe } });
        return { statut: 200, corps: p };
      });
    },
  },
  {
    // Stations proches pour la carte « Eau » (décision 0069) : la mairie choisit
    // le cours d’eau et la nappe affichés, ou laisse le choix automatique.
    methode: 'get', chemin: '/api/admin/stations-eau',
    roles: ['admin_commune'],
    executer: async (req, { pool, sourcesEnvironnement }) => {
      const { rows: [c] } = await withContext(pool, contexteAdmin(req.admin), (q) => q.query(
        'SELECT id, latitude::float8 AS latitude, longitude::float8 AS longitude FROM commune WHERE id = $1', [req.admin.commune_id],
      ));
      if (!c) return { statut: 404, corps: { erreur: 'introuvable' } };
      if (!sourcesEnvironnement?.stationsEau || c.latitude === null) return { statut: 200, corps: { hydro: null, nappe: null, auto: { hydro: null, nappe: null } } };
      try {
        return { statut: 200, corps: await sourcesEnvironnement.stationsEau(c) };
      } catch (e) {
        console.error(`stations eau : ${e.message}`);
        return { statut: 503, corps: { erreur: 'stations indisponibles pour l’instant' } };
      }
    },
  },
  {
    methode: 'post', chemin: '/api/admin/agenda/importer',
    roles: ['admin_commune'],
    executer: async (req, { pool, fetchAgenda }) => {
      const a = req.admin;
      const { rows: [p] } = await withContext(pool, contexteAdmin(a), (q) => q.query(
        'SELECT agenda_ical_url FROM commune_preference WHERE commune_id = $1', [a.commune_id],
      ));
      if (!p?.agenda_ical_url) return { statut: 409, corps: { erreur: 'aucun agenda iCal déclaré' } };
      const r = await importerAgenda(pool, { commune_id: a.commune_id, territoire_id: a.territoire_id, url: p.agenda_ical_url }, { fetch: fetchAgenda });
      return { statut: r.ok ? 200 : 502, corps: r };
    },
  },
  {
    // Import OpenAgenda à la demande (décision 0066) ; la tâche horaire le refait toutes les 3 heures.
    methode: 'post', chemin: '/api/admin/agenda/openagenda/importer',
    roles: ['admin_commune'],
    executer: async (req, { pool, fetchAgenda, cleOpenAgenda }) => {
      const a = req.admin;
      const { rows: [p] } = await withContext(pool, contexteAdmin(a), (q) => q.query(
        `SELECT p.agenda_openagenda, c.code_insee, c.nom FROM commune_preference p JOIN commune c ON c.id = p.commune_id
          WHERE p.commune_id = $1`, [a.commune_id],
      ));
      if (!p?.agenda_openagenda) return { statut: 409, corps: { erreur: 'aucun agenda OpenAgenda déclaré' } };
      const r = await importerOpenAgenda(pool, { commune_id: a.commune_id, territoire_id: a.territoire_id, agenda: p.agenda_openagenda, code_insee: p.code_insee, nom: p.nom },
        { fetch: fetchAgenda, cle: cleOpenAgenda });
      return r.ok ? { statut: 200, corps: r } : { statut: 502, corps: { ...r, erreur: r.etat } };
    },
  },
];
