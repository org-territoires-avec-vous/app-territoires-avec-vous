// API de l’habitant (BF-10, BF-06 ; T13), relative à l’adresse de la commune.
// Contexte « public » de CETTE commune : la RLS ne laisse voir que ce qui est
// publié pour elle (son fil, et les publications du territoire qui la ciblent).
import { Router } from 'express';
import { withContext } from '../db/contexte.js';
import { creerLimite, limiteHorsContexte } from '../lib/limite.js';
import { prefixeCommune, demanderEnvoi, RefusFichier } from '../lib/fichiers.js';
import { contextePublic, creerSignalement, lireCible, lireSignalement, suivre } from '../lib/signalements.js';
import { communeAuPoint } from '../lib/geo.js';
import { pageProposer } from '../lib/invitation.js';
import { creerEnvironnement } from '../lib/environnement.js';
import { etatSite, heureDeParis, ordonner } from '../lib/dechetteries.js';
import { lireSites } from './dechetteries.js';
import { urbanisme } from '../lib/urbanisme.js';
import { creerCache, lireQuestion, rangerParCategorie, repondre } from '../lib/mel.js';
import { CATEGORIES_MEL } from '../lib/mel-categories.js';
import { CATEGORIES as CATEGORIES_SERVICE } from '../lib/services.js';
import { dateParis, passages } from '../lib/marches.js';
import { positionArrondie } from '../lib/carburants.js';
import { cleDoublon, dedoublonner } from '../lib/sorties.js';
import { empreinte, lireDemande, mailCode, nouveauCode, nouvelleDemande } from '../lib/annuaire-interesses.js';
import { secteur } from '../lib/annuaire-sirene.js';
import { ROLES as ROLES_CONSEIL, presenterConseil } from '../lib/conseil.js';
import { CATEGORIES as CATEGORIES_IDEE, ICONES as ICONES_IDEE, STATUTS as STATUTS_IDEE, lireIdee } from '../lib/idees.js';
import { prevenirIdee } from '../lib/notifications.js';

const CHAMPS = `p.id, p.canal, p.type, p.titre, p.corps, p.debut, p.fin, p.lieu, p.publie_le, p.photos, p.video_media, p.jaime,
  p.source_ical IS NOT NULL AS importe`;
const B64URL = /^[A-Za-z0-9_-]{1,200}={0,2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function routesHabitant(obtenirPool, { stockage = null, clePush = null, envoyerMail = null, limiteSignalements = { max: 10, fenetreMs: 3600_000 }, sourcesEnvironnement = null, sourcesFiche = null, ia = null, limiteMel = { max: 20, fenetreMs: 3600_000 }, trouverCommune = communeAuPoint } = {}) {
  const router = Router();
  const environnement = sourcesEnvironnement ? creerEnvironnement(sourcesEnvironnement) : null;
  const limite = creerLimite({ nom: 'envois', ...limiteSignalements });
  // Limite par adresse IP et commune du signalement (celle du lieu, décision 0056).
  // Compteurs en base (décision 0078) : partagés par toutes les instances.
  const trop = async (q, req, commune = req.adresse?.commune_id) => !(await limite(q, `${req.ip}|${commune}`));
  const tropHorsContexte = limiteHorsContexte(obtenirPool, limite);
  const limiteGeo = creerLimite({ nom: 'geo', max: 30, fenetreMs: 3600_000 });
  const limiteQuestions = limiteHorsContexte(obtenirPool, creerLimite({ nom: 'mel', ...limiteMel }));
  const limiteVotes = creerLimite({ nom: 'votes', max: 60, fenetreMs: 3600_000 });
  const limiteStats = creerLimite({ nom: 'stats', max: 300, fenetreMs: 3600_000 });
  const cacheMel = creerCache();
  // ⛔ Une source externe (API Géo, météo, Géoportail, e-mail) ne s’appelle JAMAIS
  // dans une transaction (décision 0094) : elle garderait une des dix connexions
  // le temps de sa réponse, et dix appels lents bloqueraient toute l’application.
  // parEtapes donne `base(fn)`, une transaction courte par appel ; l’externe
  // s’appelle entre deux. avecCommune : une seule transaction, base seule.
  const parEtapes = (fn) => async (req, res, next) => {
    const a = req.adresse;
    if (!a?.commune_id) return res.status(404).json({ erreur: 'adresse inconnue' });
    try {
      const corps = await fn((f) => withContext(obtenirPool(), contextePublic(a), f), req, a);
      if (corps?.statut) return res.status(corps.statut).json(corps.corps);
      res.set('Cache-Control', 'no-cache').json(corps);
    } catch (e) {
      next(e);
    }
  };

  const avecCommune = (fn) => parEtapes((base, req, a) => base((q) => fn(q, req, a)));

  // « Autour de moi » (décisions 0058 et 0075) : la position arrive arrondie à
  // deux décimales, dans le corps d’un POST, et n’est qu’un paramètre de
  // lecture — jamais enregistrée ni journalisée. Une limite par adresse IP et
  // par commune, commune à tous les écrans.
  const limiteAutour = creerLimite({ nom: 'autour', max: 120, fenetreMs: 3600_000 });
  const autourDeMoi = (nom, lire) => router.post(`/api/${nom}/autour`, avecCommune(async (q, req, a) => {
    if (!(await limiteAutour(q, `${nom}|${req.ip}|${a.commune_id}`))) return { statut: 429, corps: { erreur: 'trop de demandes' } };
    const position = positionArrondie(req.body?.latitude, req.body?.longitude);
    if (!position) return { statut: 400, corps: { erreur: 'position invalide' } };
    return lire(q, a, position);
  }));

  // Les photos : adresses publiques des médias publics (la RLS cache les privés).
  async function photos(q, lignes) {
    const ids = [...new Set(lignes.flatMap((l) => [...l.photos, ...(l.video_media ? [l.video_media] : [])]))];
    const urls = new Map();
    if (ids.length && stockage) {
      const { rows } = await q.query('SELECT id, cle_objet, texte_alt FROM media WHERE id = ANY($1)', [ids]);
      for (const m of rows) urls.set(m.id, { url: stockage.urlPublique(m.cle_objet), alt: m.texte_alt ?? '' });
    }
    return lignes.map(({ video_media: v, ...l }) => ({ ...l, photos: l.photos.map((id) => urls.get(id)).filter(Boolean), video: (v && urls.get(v)?.url) ?? null }));
  }

  // Deux onglets distincts : « Ma commune » (son fil et les relais qu’elle a
  // choisis) et celui du territoire (à son nom, publications qui la ciblent).
  router.get('/api/publications', avecCommune(async (q, req, a) => {
    // Communes suivies (décision 0037) : lues par une fonction d’entrée, dans le territoire.
    if (req.query.onglet === 'suivies') {
      const ids = String(req.query.communes ?? '').split(',').filter((x) => UUID.test(x)).slice(0, 30);
      const { rows } = ids.length
        ? await q.query('SELECT * FROM app.publications_suivies($1)', [ids])
        : { rows: [] };
      return {
        onglet: 'suivies',
        publications: rows.map(({ photos: ph, ...r }) => ({
          ...r, canal: 'commune', type: 'actualite',
          photos: stockage ? ph.map((m) => ({ url: stockage.urlPublique(m.cle), alt: m.alt })) : [],
        })),
      };
    }
    const onglet = req.query.onglet === 'territoire' ? 'territoire' : 'commune';
    const { rows } = onglet === 'commune'
      ? await q.query(
        `SELECT ${CHAMPS}, false AS relaye FROM publication p WHERE p.commune_id = $1 AND p.type = 'actualite'
         UNION ALL
         SELECT ${CHAMPS}, true AS relaye FROM publication p
          WHERE p.canal = 'territoire' AND EXISTS (SELECT 1 FROM publication_relai r WHERE r.publication_id = p.id AND r.commune_id = $1)
         ORDER BY publie_le DESC LIMIT 50`, [a.commune_id],
      )
      : await q.query(`SELECT ${CHAMPS}, false AS relaye FROM publication p WHERE p.canal = 'territoire' ORDER BY p.publie_le DESC LIMIT 50`);
    const { rows: [t] } = await q.query('SELECT nom FROM territoire WHERE id = $1', [a.territoire_id]);
    return { onglet, territoire: t?.nom ?? null, publications: await photos(q, rows) };
  }));

  // L’agenda du territoire (décision 0054) : les manifestations de toutes les
  // communes servies et de l’intercommunalité, lues par une fonction d’entrée
  // (la RLS du contexte public ne montre que la commune de l’adresse).
  router.get('/api/agenda/territoire', avecCommune(async (q, _req, a) => {
    const { rows } = await q.query('SELECT * FROM app.agenda_territoire()');
    const { rows: [t] } = await q.query('SELECT nom FROM territoire WHERE id = $1', [a.territoire_id]);
    const { rows: [p] } = await q.query('SELECT rayon_evenements_km FROM commune_preference WHERE commune_id = $1', [a.commune_id]);
    return {
      territoire: t?.nom ?? null,
      rayon_km: p?.rayon_evenements_km ?? 15,
      evenements: rows.map(({ photos: ph, distance_km: d, ...e }) => ({
        ...e,
        ici: e.commune_id === a.commune_id,
        distance_km: d === null ? null : Number(d),
        photos: stockage ? ph.map((m) => ({ url: stockage.urlPublique(m.cle), alt: m.alt })) : [],
      })),
    };
  }));

  // Services intercommunaux (T26, décision 0057) : ceux qui s’affichent dans
  // la commune de l’adresse, avec la distance de chaque lieu depuis la mairie.
  // « Autour de moi » (décision 0075) : la distance de chaque lieu depuis le point.
  async function services(q, a, position) {
    const { rows } = await q.query('SELECT * FROM app.services_territoire($1, $2)', [position?.latitude ?? null, position?.longitude ?? null]);
    const { rows: [t] } = await q.query('SELECT nom FROM territoire WHERE id = $1', [a.territoire_id]);
    return {
      territoire: t?.nom ?? null,
      autour: position ? 'moi' : 'mairie',
      categories: CATEGORIES_SERVICE,
      services: rows.map((s) => ({ ...s, lieux: s.lieux.map((l) => ({ ...l, distance_km: l.distance_km === null ? null : Number(l.distance_km) })) })),
    };
  }
  router.get('/api/services', avecCommune((q, _req, a) => services(q, a, null)));
  autourDeMoi('services', services);

  // Conseil municipal (T32, décision 0070) : les élus de la commune de l’adresse,
  // dans l’ordre (maire, adjoints, délégués, conseillers), et les commissions.
  // Une liste vide dit « pas encore publiée » ; rien n’est repris du RNE sans la mairie.
  router.get('/api/conseil', avecCommune(async (q) => {
    const { rows: elus } = await q.query('SELECT id, prenom, nom, fonction, delegation, photo_media, vignette_media FROM conseil_elu');
    const { rows: commissions } = await q.query('SELECT id, nom FROM conseil_commission');
    const { rows: membres } = await q.query('SELECT commission_id, elu_id, role FROM conseil_membre');
    const ids = elus.flatMap((e) => [e.photo_media, e.vignette_media]).filter(Boolean);
    const { rows: medias } = ids.length ? await q.query('SELECT id, cle_objet FROM media WHERE id = ANY($1)', [ids]) : { rows: [] };
    const cles = new Map(medias.map((m) => [m.id, m.cle_objet]));
    return { roles: ROLES_CONSEIL, ...presenterConseil(elus, commissions, membres, (id) => (stockage && cles.has(id) ? stockage.urlPublique(cles.get(id)) : null)) };
  }));

  // Associations et entreprises (T31, décision 0068) : lues sur le site de la
  // commune et dans Sirene, publiées sans relecture, avec leur source et leur
  // date. Sans lecture réussie, la liste est vide et l’écran le dit.
  router.get('/api/annuaire/:genre', avecCommune(async (q, req, a) => {
    const genre = { associations: 'association', entreprises: 'entreprise' }[req.params.genre];
    if (!genre) return { statut: 404, corps: { erreur: 'introuvable' } };
    const { rows } = await q.query('SELECT * FROM app.annuaire($1)', [genre]);
    const { rows: [p] } = await q.query(
      'SELECT associations_le, associations_url, entreprises_le FROM commune_preference WHERE commune_id = $1', [a.commune_id],
    );
    return {
      genre,
      lu_le: (genre === 'association' ? p?.associations_le : p?.entreprises_le) ?? null,
      source_url: genre === 'association' ? (p?.associations_url ?? null) : null,
      fiches: rows.map(({ source, source_url: _s, lu_le: _l, ...f }) => ({
        ...f, declaree: source === 'declaration', ...(genre === 'entreprise' && { secteur: secteur(f.activite) }),
      })),
    };
  }));

  // « C’est mon entreprise / mon association », « Mon association n’y est pas »
  // (T31, décision 0068) : la demande envoie un code, la confirmation applique.
  // L’adresse du code est choisie par la base (adresse connue d’abord) ; la
  // réponse ne la montre que masquée.
  router.post('/api/annuaire/demande', parEtapes(async (base, req) => {
    const d = lireDemande(req.body);
    if (d.erreur) return { statut: 400, corps: { erreur: d.erreur } };
    const demande = nouvelleDemande();
    const code = nouveauCode();
    const { r, c, f } = await base(async (q) => {
      const { rows: [etat] } = await q.query(
        'SELECT * FROM app.annuaire_demander($1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [d.genre, d.cle, d.action, d.identifiant, d.donnees, d.email, req.ip ?? '', empreinte(demande), code],
      );
      const { rows: [commune] } = await q.query('SELECT nom FROM commune WHERE id = app.commune()');
      const { rows: [fiche] } = await q.query('SELECT nom FROM app.annuaire($1) WHERE cle = $2', [d.genre, d.cle]);
      return { r: etat, c: commune, f: fiche };
    });
    if (r.etat === 'limite') return { statut: 429, corps: { erreur: 'trop de demandes, réessayez dans une heure' } };
    if (r.etat === 'introuvable') return { statut: 404, corps: { erreur: 'fiche introuvable, ou numéro SIRET qui ne correspond pas' } };
    if (r.etat === 'existe') return { statut: 409, corps: { erreur: 'cette association figure déjà dans l’annuaire' } };
    if (r.etat === 'email') return { statut: 400, corps: { erreur: 'adresse e-mail attendue pour recevoir le code' } };
    const m = mailCode(c.nom, f?.nom ?? d.donnees.nom ?? '', d.action, code);
    if (!envoyerMail) return { statut: 503, corps: { erreur: 'envoi des e-mails indisponible' } };
    await envoyerMail({ a: r.destination, sujet: m.sujet, texte: m.texte });
    return { demande, envoye_a: r.affichee, adresse_connue: r.connue };
  }));

  router.post('/api/annuaire/confirmer', avecCommune(async (q, req) => {
    const demande = String(req.body?.demande ?? '');
    const code = String(req.body?.code ?? '').replace(/\s/g, '');
    if (!B64URL.test(demande) || !/^[0-9]{6}$/.test(code)) return { statut: 400, corps: { erreur: 'code à 6 chiffres attendu' } };
    const { rows: [r] } = await q.query('SELECT app.annuaire_confirmer($1, $2) AS action', [empreinte(demande), code]);
    if (!r.action) return { statut: 400, corps: { erreur: 'code incorrect ou expiré' } };
    return { action: r.action };
  }));

  // Marchés du territoire (T27, décision 0057) : ceux de toutes les communes
  // servies, avec leurs passages des sept jours à venir, comptés en dates de
  // calendrier de Paris (lib/marches.js) ; une date annulée reste, marquée.
  // « Autour de moi » (décision 0075) : distances depuis le point, même rayon.
  async function marches(q, a, position) {
    const { rows } = await q.query('SELECT * FROM app.marches_territoire($1, $2)', [position?.latitude ?? null, position?.longitude ?? null]);
    const { rows: [t] } = await q.query('SELECT nom FROM territoire WHERE id = $1', [a.territoire_id]);
    const { rows: [p] } = await q.query('SELECT rayon_evenements_km FROM commune_preference WHERE commune_id = $1', [a.commune_id]);
    const aujourdhui = dateParis();
    return {
      territoire: t?.nom ?? null,
      autour: position ? 'moi' : 'mairie',
      rayon_km: p?.rayon_evenements_km ?? 15,
      aujourdhui,
      marches: rows.map(({ distance_km: d, ...m }) => ({
        ...m, ici: m.commune_id === a.commune_id, distance_km: d === null ? null : Number(d), passages: passages(m, aujourdhui),
      })),
    };
  }
  router.get('/api/marches', avecCommune((q, _req, a) => marches(q, a, null)));
  autourDeMoi('marches', marches);

  // Objets trouvés (décision 0091) : ceux de la commune de l’adresse, pas encore
  // rendus (la RLS du public ne laisse passer qu’eux).
  router.get('/api/objets-trouves', avecCommune(async (q) => {
    const { rows } = await q.query(`SELECT o.id, o.nom, o.lieu, to_char(o.trouve_le, 'YYYY-MM-DD') AS trouve_le, m.cle_objet
      FROM objet_trouve o LEFT JOIN media m ON m.id = o.photo_media ORDER BY o.trouve_le DESC, o.cree_le DESC LIMIT 200`);
    return { objets: rows.map(({ cle_objet: cle, ...o }) => ({ ...o, photo: stockage && cle ? stockage.urlPublique(cle) : null })) };
  }));

  // Sorties autour de nous (décision 0072) : dans le rayon de la mairie, les
  // manifestations de l’agenda du territoire (distance entre mairies, comme
  // « Autour de nous ») et les événements des agendas OpenAgenda suivis par
  // l’intercommunalité (distance au lieu de l’événement). Un même événement
  // ne s’affiche qu’une fois : l’agenda du territoire passe devant.
  // « Autour de moi » (décision 0075) : le rayon de la mairie, mesuré depuis le point.
  async function sorties(q, a, position) {
    const p = [position?.latitude ?? null, position?.longitude ?? null];
    const { rows: agenda } = await q.query('SELECT * FROM app.agenda_territoire($1, $2)', p);
    const { rows: ext } = await q.query('SELECT * FROM app.sorties_autour($1, $2)', p);
    const { rows: agendas } = await q.query('SELECT * FROM app.sorties_agendas()');
    const { rows: [c] } = await q.query(
      `SELECT c.nom, c.latitude IS NOT NULL AS situee, coalesce(p.rayon_evenements_km, 15) AS rayon, t.nom AS territoire
         FROM commune c JOIN territoire t ON t.id = c.territoire_id LEFT JOIN commune_preference p ON p.commune_id = c.id WHERE c.id = $1`, [a.commune_id],
    );
    const rayon = c?.rayon ?? 15;
    const maintenant = new Date();
    const territoire = agenda
      .filter((e) => e.debut && new Date(e.fin ?? e.debut) >= maintenant)
      .filter((e) => e.canal === 'territoire' || (!position && e.commune_id === a.commune_id) || (e.distance_km !== null && Number(e.distance_km) <= rayon))
      .map((e) => ({
        source: e.canal === 'territoire' ? 'territoire' : 'commune', titre: e.titre, debut: e.debut, fin: e.fin, lieu: e.lieu,
        commune: e.canal === 'territoire' ? (c?.territoire ?? null) : e.commune, ici: e.commune_id === a.commune_id,
        distance_km: e.canal === 'territoire' || e.distance_km === null ? null : Number(e.distance_km),
        cle: cleDoublon(e.titre, e.debut),
      }));
    const externes = ext.map((e) => ({
      source: 'openagenda', agenda: e.agenda, uid: e.uid, titre: e.titre, debut: e.debut, fin: e.fin, lieu: e.lieu, ville: e.ville,
      lien: e.lien, distance_km: Number(e.distance_km), cle: e.cle,
    }));
    const { gardes, ecartes } = dedoublonner([...territoire, ...externes]);
    gardes.sort((x, y) => new Date(x.debut) - new Date(y.debut));
    return {
      commune: c?.nom ?? null,
      autour: position ? 'moi' : 'mairie',
      mairie_situee: Boolean(c?.situee),
      rayon_km: rayon,
      agendas: agendas.map((x) => ({ nom: x.nom, lu_le: x.lu_le, en_panne: Boolean(x.echec_le && (!x.lu_le || x.echec_le > x.lu_le)) })),
      doublons: ecartes,
      evenements: gardes.slice(0, 200).map(({ cle, uid, ...e }) => e),
    };
  }
  router.get('/api/sorties', avecCommune((q, _req, a) => sorties(q, a, null)));
  autourDeMoi('sorties', sorties);

  // Carburants (T29, décision 0058) : les stations dans le rayon de la mairie
  // (le réglage de l’agenda), ou autour d’une position envoyée par
  // « Autour de moi » — arrondie à deux décimales, jamais enregistrée ni
  // journalisée : elle voyage dans le corps d’un POST, pas dans l’adresse.
  async function carburants(q, a, position) {
    const { rows } = await q.query('SELECT * FROM app.carburants_autour($1, $2)', [position?.latitude ?? null, position?.longitude ?? null]);
    const { rows: [c] } = await q.query(
      `SELECT c.nom, c.latitude AS lat, c.longitude AS lon, c.latitude IS NOT NULL AS situee, coalesce(p.rayon_evenements_km, 15) AS rayon, app.carburants_flux() AS lu_le
         FROM commune c LEFT JOIN commune_preference p ON p.commune_id = c.id WHERE c.id = $1`, [a.commune_id],
    );
    return {
      commune: c?.nom ?? null,
      rayon_km: c?.rayon ?? 15,
      autour: position ? 'moi' : 'mairie',
      // Le point autour duquel on cherche, pour la carte : la mairie, ou la
      // position déjà arrondie de « Autour de moi » (renvoyée, jamais écrite).
      centre: position ?? (c?.situee ? { latitude: Number(c.lat), longitude: Number(c.lon) } : null),
      mairie_situee: Boolean(c?.situee),
      lu_le: c?.lu_le ?? null,
      stations: rows.map((s) => ({
        ...s,
        distance_km: s.distance_km === null ? null : Number(s.distance_km),
        latitude: s.latitude === null ? null : Number(s.latitude),
        longitude: s.longitude === null ? null : Number(s.longitude),
        prix: s.prix.map((x) => ({ ...x, prix: Number(x.prix) })),
      })),
    };
  }
  const limiteCarburants = creerLimite({ nom: 'carburants', max: 120, fenetreMs: 3600_000 });
  router.get('/api/carburants', avecCommune((q, _req, a) => carburants(q, a, null)));
  router.post('/api/carburants/autour', avecCommune(async (q, req, a) => {
    if (!(await limiteCarburants(q, `${req.ip}|${a.commune_id}`))) return { statut: 429, corps: { erreur: 'trop de demandes' } };
    const position = positionArrondie(req.body?.latitude, req.body?.longitude);
    if (!position) return { statut: 400, corps: { erreur: 'position invalide' } };
    return carburants(q, a, position);
  }));

  // Bus et trains (T30, décision 0062) : les arrêts affichés pour la commune
  // (automatiques, affinés par la mairie) et leurs départs sur 7 jours, lus en
  // base — jamais aux sources pendant la requête. Chaque source dit quand elle
  // a été lue : des horaires anciens se voient.
  // « Autour de moi » (porteur, 14 décembre 2026) : la position arrondie
  // (deux décimales, jamais enregistrée) remplace la mairie ; arrêts de car à
  // 3 km du point arrondi, coordonnées jointes pour que le navigateur recalcule
  // la distance exacte et ne garde que ceux à 2 km.
  async function transports(q, a, position) {
    const p = position ? [position.latitude, position.longitude] : [null, null];
    const aujourdhui = heureDeParis(new Date()).date;
    const fin = new Date(`${aujourdhui}T12:00:00Z`); fin.setUTCDate(fin.getUTCDate() + 6);
    const { rows: arrets } = await q.query('SELECT source, id, nom, train, distance_km, latitude, longitude FROM app.transports_arrets($1, $2) WHERE affiche', p);
    const { rows: departs } = await q.query('SELECT * FROM app.transports_departs($1, $2, $3, $4)', [aujourdhui, fin.toISOString().slice(0, 10), ...p]);
    const { rows: sources } = await q.query('SELECT * FROM app.transports_sources()');
    const { rows: [c] } = await q.query('SELECT nom, latitude AS lat, longitude AS lon, latitude IS NOT NULL AS situee FROM commune WHERE id = $1', [a.commune_id]);
    // Info trafic (décision 0063) : l’état de chaque flux (lu quand, frais ou
    // non) et ses alertes qui touchent un arrêt affiché.
    const { rows: trafic } = await q.query('SELECT * FROM app.transports_trafic($1, $2)', p);
    const utiles = new Set(arrets.map((x) => x.source));
    const flux = new Map();
    for (const t of trafic) {
      if (!flux.has(t.flux)) flux.set(t.flux, { source: t.source, libelle: t.libelle, lu_le: t.reussite_le, frais: t.frais });
    }
    const alertes = new Map();
    for (const t of trafic.filter((x) => x.alerte_id)) {
      const cle = `${t.source}|${t.alerte_id}`;
      if (!alertes.has(cle)) alertes.set(cle, { source: t.source, entete: t.entete, description: t.description, url: t.url, effet: t.effet, debut: t.debut, fin: t.fin, arrets: t.arrets });
    }
    return {
      commune: c?.nom ?? null,
      autour: position ? 'moi' : 'mairie',
      mairie_situee: Boolean(c?.situee),
      // « Voir la carte » (porteur, 20 décembre 2026) : le point autour duquel
      // on cherche (la mairie, ou la position déjà arrondie, jamais écrite).
      centre: position ?? (c?.situee ? { latitude: Number(c.lat), longitude: Number(c.lon) } : null),
      aujourdhui,
      sources: sources.filter((s) => utiles.has(s.id)),
      trafic: { flux: [...flux.values()], alertes: [...alertes.values()] },
      // Coordonnées toujours jointes : la carte place l’arrêt, et « Autour de
      // moi » recalcule la distance exacte sur le téléphone.
      arrets: arrets.map(({ latitude, longitude, ...x }) => ({
        ...x, distance_km: x.distance_km === null ? null : Number(x.distance_km),
        latitude: latitude === null ? null : Number(latitude), longitude: longitude === null ? null : Number(longitude),
        departs: departs.filter((d) => d.source === x.source && d.arret_id === x.id)
          .map(({ source: _s, arret_id: _a, trajet: _t, route: _r, retard_min, etat, ...d }) => ({
            ...d, ...(retard_min !== null || etat ? { retard_min, etat } : {}),
          })),
      })),
    };
  }
  router.get('/api/transports', avecCommune((q, _req, a) => transports(q, a, null)));
  router.post('/api/transports/autour', avecCommune(async (q, req, a) => {
    if (!(await limiteCarburants(q, `transports|${req.ip}|${a.commune_id}`))) return { statut: 429, corps: { erreur: 'trop de demandes' } };
    const position = positionArrondie(req.body?.latitude, req.body?.longitude);
    if (!position) return { statut: 400, corps: { erreur: 'position invalide' } };
    return transports(q, a, position);
  }));

  // L’agenda de la commune : ses événements (y compris importés) et ceux du territoire qu’elle relaie.
  router.get('/api/agenda', avecCommune(async (q, _req, a) => {
    const { rows } = await q.query(
      `SELECT ${CHAMPS} FROM publication p
        WHERE (p.type = 'evenement' OR p.agenda) AND coalesce(p.fin, p.debut) >= now() - interval '1 day'
          AND (p.commune_id = $1 OR EXISTS (SELECT 1 FROM publication_relai r WHERE r.publication_id = p.id AND r.commune_id = $1))
        ORDER BY p.debut LIMIT 100`, [a.commune_id],
    );
    return { evenements: await photos(q, rows) };
  }));

  // L’accueil : le bandeau du territoire, s’il est choisi par la mairie (oui par défaut).
  router.get('/api/accueil', avecCommune(async (q, _req, a) => {
    const { rows: [p] } = await q.query('SELECT bandeau_territoire FROM commune_preference WHERE commune_id = $1', [a.commune_id]);
    const { rows: [t] } = await q.query('SELECT nom FROM territoire WHERE id = $1', [a.territoire_id]);
    if (p && !p.bandeau_territoire) return { territoire: t?.nom ?? null, bandeau: null };
    const { rows } = await q.query(
      `SELECT p.id, p.type, p.titre, p.publie_le FROM publication p WHERE p.canal = 'territoire' ORDER BY p.publie_le DESC LIMIT 3`,
    );
    return { territoire: t?.nom ?? null, bandeau: rows };
  }));

  // Les communes du territoire (décision 0037) : pour passer de l’une à l’autre et en suivre.
  router.get('/api/territoire/communes', avecCommune(async (q, _req, a) => {
    const { rows } = await q.query('SELECT id, nom, hote, chemin FROM app.communes_du_territoire()');
    const { rows: [t] } = await q.query('SELECT nom FROM territoire WHERE id = $1', [a.territoire_id]);
    return { territoire: t?.nom ?? null, communes: rows.map((c) => ({ ...c, ici: c.id === a.commune_id })) };
  }));

  router.get('/api/push/cle', (req, res) => {
    if (!req.adresse?.commune_id) return res.status(404).json({ erreur: 'adresse inconnue' });
    if (!clePush) return res.status(503).json({ erreur: 'notifications non configurées' });
    res.json({ cle: clePush, vigilance: Boolean(sourcesEnvironnement?.alertesVigilance) });
  });

  // Abonnements séparés « Ma commune » / « Mon territoire » (BF-06).
  // Une installation de plus (décision 0033, comme MAT) : l’application la
  // déclare à sa première ouverture installée ; aucun identifiant n’est gardé.
  router.post('/api/installation', avecCommune(async (q, req) => {
    if (await trop(q, req)) return { statut: 429, corps: { erreur: 'trop de demandes' } };
    const { rows: [r] } = await q.query('SELECT app.compter_installation() AS nombre');
    return r.nombre === null ? { statut: 404, corps: { erreur: 'adresse inconnue' } } : { statut: 200, corps: { nombre: r.nombre } };
  }));

  router.post('/api/push/abonnement', avecCommune(async (q, req) => {
    const b = req.body ?? {};
    const ok = typeof b.endpoint === 'string' && /^https:\/\/\S{1,1000}$/.test(b.endpoint)
      && B64URL.test(b.keys?.p256dh ?? '') && B64URL.test(b.keys?.auth ?? '')
      && typeof b.ma_commune === 'boolean' && typeof b.mon_territoire === 'boolean'
      && (b.communes_suivies === undefined || (Array.isArray(b.communes_suivies) && b.communes_suivies.length <= 30 && b.communes_suivies.every((x) => UUID.test(x))))
      && (b.vigilance === undefined || b.vigilance === null || [2, 3, 4].includes(b.vigilance));
    if (!ok) return { statut: 400, corps: { erreur: 'abonnement invalide' } };
    const { rows: [r] } = await q.query(
      'SELECT app.enregistrer_abonnement($1, $2, $3, $4, $5, $6, $7) AS ok',
      [b.endpoint, b.keys.p256dh, b.keys.auth, b.ma_commune, b.mon_territoire, b.communes_suivies ?? [], b.vigilance ?? null],
    );
    return r.ok ? { statut: 200, corps: { ma_commune: b.ma_commune, mon_territoire: b.mon_territoire, vigilance: b.vigilance ?? null } }
      : { statut: 409, corps: { erreur: 'abonnement rattaché à une autre commune' } };
  }));

  router.post('/api/push/desabonnement', avecCommune(async (q, req) => {
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== 'string') return { statut: 400, corps: { erreur: 'endpoint attendu' } };
    const { rows: [r] } = await q.query('SELECT app.retirer_abonnement($1) AS ok', [endpoint]);
    return r.ok ? { statut: 200, corps: { ma_commune: false, mon_territoire: false } } : { statut: 404, corps: { erreur: 'introuvable' } };
  }));

  // Météo, vigilance, crues, risques, eau (T15) : chaque source a son état
  // (ok, indisponible, non configurée) ; jamais de valeur par défaut.
  router.get('/api/environnement', parEtapes(async (base, _req, a) => {
    if (!environnement) return { statut: 503, corps: { erreur: 'sources non configurées' } };
    // Stations de la carte « Eau » choisies par la mairie (décision 0069) : NULL = automatique.
    const { rows: [c] } = await base((q) => q.query(
      `SELECT c.id, c.code_insee, c.departement, c.latitude::float8 AS latitude, c.longitude::float8 AS longitude, p.station_hydro, p.station_nappe
         FROM commune c LEFT JOIN commune_preference p ON p.commune_id = c.id WHERE c.id = $1`, [a.commune_id]));
    if (!c) return { statut: 404, corps: { erreur: 'adresse inconnue' } };
    return environnement(c);
  }));

  // Fenêtre météo de MAT (décision 0043) : prévision complète au point de la
  // mairie (datée, « périmée » si Open-Meteo refuse), vigilance du département
  // au format de MAT, qualité de l’air et pollens. Chaque partie peut manquer :
  // elle est alors absente, jamais remplacée par une valeur par défaut.
  router.get('/api/meteo', parEtapes(async (base, _req, a) => {
    if (!sourcesEnvironnement?.prevision) return { statut: 503, corps: { erreur: 'sources non configurées' } };
    const { rows: [c] } = await base((q) => q.query('SELECT id, nom, code_insee, departement, latitude::float8 AS latitude, longitude::float8 AS longitude FROM commune WHERE id = $1', [a.commune_id]));
    if (!c) return { statut: 404, corps: { erreur: 'adresse inconnue' } };
    const essai = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }));
    const [prev, vig, air, dep] = await Promise.all([
      essai(sourcesEnvironnement.prevision(c)), essai(sourcesEnvironnement.vigilanceMat(c)),
      essai(sourcesEnvironnement.air(c)), essai(sourcesEnvironnement.departement(c.departement)),
    ]);
    if (!prev.ok) {
      console.error(`météo (${c.code_insee}) : ${prev.e.message}`);
      return { statut: 503, corps: { erreur: 'météo indisponible pour le moment' } };
    }
    const nomDep = dep.ok ? dep.v : null;
    const codeDep = String(c.departement ?? '').trim();
    return {
      commune: c.nom,
      zone: { libelle: nomDep ? `${nomDep} (${codeDep})` : `Département ${codeDep}`.trim(), sur: nomDep ? `le département (${nomDep})` : 'le département' },
      forecast: prev.v.donnees, lu_le: prev.v.lu_le, stale: prev.v.stale,
      vigilance: vig.ok ? vig.v : null,
      vigilance_etat: vig.ok ? 'ok' : vig.e?.constructor?.name === 'NonConfiguree' ? 'non_configuree' : 'indisponible',
      air: air.ok ? air.v : null,
      normales: null,
    };
  }));

  // Déchetteries du territoire (T16) : la plus proche de la mairie d’abord (la
  // page met en tête celle de l’habitant, sinon celle de la mairie),
  // « ouverte » ou « fermée » à l’heure de Paris.
  // « Autour de moi » (décision 0075) : les sites du territoire, du plus proche du point au plus loin.
  async function dechetteries(q, a, position) {
    const { rows: [mairie] } = await q.query('SELECT latitude::float8 AS latitude, longitude::float8 AS longitude FROM commune WHERE id = $1', [a.commune_id]);
    const c = position ?? mairie;
    const maintenant = new Date();
    const aujourdhui = heureDeParis(maintenant).date;
    const sites = (await lireSites(q)).filter((s) => s.actif)
      .map(({ fermetures, ...s }) => ({ ...s, etat: etatSite(s, fermetures, maintenant), fermetures: fermetures.filter((f) => f.au >= aujourdhui) }));
    // Celle choisie par la mairie (décision 0047) ; null = la plus proche.
    const { rows: [pref] } = await q.query('SELECT dechetterie_defaut FROM commune_preference WHERE commune_id = $1', [a.commune_id]);
    const defaut = sites.some((s) => s.id === pref?.dechetterie_defaut) ? pref.dechetterie_defaut : null;
    return { calcule_le: maintenant.toISOString(), autour: position ? 'moi' : 'mairie', defaut, dechetteries: ordonner(sites, c) };
  }
  router.get('/api/dechetteries', avecCommune((q, _req, a) => dechetteries(q, a, null)));
  autourDeMoi('dechetteries', dechetteries);

  // Urbanisme (T17) : zone au point demandé (la mairie par défaut), document
  // officiel, contact de la mairie ; règles de la zone si l’équipe les a saisies.
  router.get('/api/urbanisme', parEtapes(async (base, req, a) => {
    let point = null;
    if (req.query.latitude !== undefined || req.query.longitude !== undefined) {
      const lat = Number(req.query.latitude); const lon = Number(req.query.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { statut: 400, corps: { erreur: 'position invalide' } };
      point = { latitude: lat, longitude: lon };
    }
    const r = await urbanisme(base, sourcesFiche ?? { zoneAuPoint: async () => { throw new Error('non configuré'); } }, a.commune_id, point);
    return r ?? { statut: 404, corps: { erreur: 'adresse inconnue' } };
  }));

  // « Mon village en 3D » (décision 0049, carte de MAT) : ce que MAT écrivait
  // en dur pour Mézières — centre, code INSEE, communes du territoire — lu ici.
  router.get('/api/carte3d', avecCommune(async (q, _req, a) => {
    const { rows: [c] } = await q.query(
      `SELECT c.nom, c.code_insee, c.latitude::float8 AS latitude, c.longitude::float8 AS longitude, f.plu_lien
         FROM commune c LEFT JOIN commune_fiche f ON f.commune_id = c.id WHERE c.id = $1`, [a.commune_id]);
    if (!c) return { statut: 404, corps: { erreur: 'adresse inconnue' } };
    const { rows: [t] } = await q.query('SELECT nom FROM territoire WHERE id = $1', [a.territoire_id]);
    const { rows: communes } = await q.query('SELECT nom, latitude, longitude FROM app.communes_du_territoire_carte()');
    return {
      nom: c.nom, insee: c.code_insee, latitude: c.latitude, longitude: c.longitude,
      document: c.plu_lien ?? null, territoire: t?.nom ?? null, communes,
    };
  }));

  // Règles du PLU par zone, pour la fiche de la carte 3D : la version la plus
  // récemment approuvée de chaque zone, telle que le super-admin l’a saisie.
  router.get('/api/plu/regles', avecCommune(async (q, _req, a) => {
    const { rows } = await q.query(
      `SELECT DISTINCT ON (zone) zone, regles, document_url FROM plu_regle
        WHERE commune_id = $1 ORDER BY zone, approuve_le DESC`, [a.commune_id]);
    return { zones: Object.fromEntries(rows.map((r) => [r.zone, { label: null, regles: r.regles, document_url: r.document_url }])) };
  }));

  // Signalements (T14) : sans compte. Par défaut dans la commune de l’adresse ;
  // `commune` désigne une autre commune servie du territoire (décision 0056) :
  // on lit alors dans SON contexte public, celui de sa propre adresse.
  // Deux transactions l’une APRÈS l’autre : imbriquées, elles prenaient deux
  // connexions, et dix demandes simultanées s’attendaient sans fin (décision 0094).
  const dansLaCible = (fn) => parEtapes(async (base, req, a) => {
    const l = await base((q) => lireCible(q, a, req.query.commune ?? req.body?.commune));
    if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
    return withContext(obtenirPool(), contextePublic(l.cible), (qc) => fn(qc, req, l.cible));
  });

  router.get('/api/signalements/categories', dansLaCible(async (q) => ({
    categories: (await q.query('SELECT id, libelle, icone FROM signalement_categorie ORDER BY ordre')).rows,
  })));

  router.post('/api/signalements/photo', dansLaCible(async (q, req, c) => {
    if (!stockage) return { statut: 503, corps: { erreur: 'stockage des fichiers non configuré' } };
    if (await trop(q, req, c.commune_id)) return { statut: 429, corps: { erreur: 'trop d’envois, réessayez plus tard' } };
    try {
      return { statut: 200, corps: demanderEnvoi(stockage, await prefixeCommune(q, c.commune_id), { usage: 'signalement', type: req.body?.type, taille: req.body?.taille }) };
    } catch (e) {
      if (e instanceof RefusFichier) return { statut: e.statut, corps: { erreur: e.message } };
      throw e;
    }
  }));

  // Hors du territoire, inviter à en parler à sa mairie (décision 0088) :
  // la commune du point, demandée par le serveur à geo.api.gouv.fr comme pour
  // un signalement ; `invitation` seulement si le territoire ne la connaît pas.
  // Panne : 503, pas d’invitation. Rien n’est enregistré, ni la position ni la
  // commune trouvée.
  router.post('/api/autour', parEtapes(async (base, req, a) => {
    if (!(await base((q) => limiteGeo(q, `autour|${req.ip}|${a.commune_id}`)))) return { statut: 429, corps: { erreur: 'trop de demandes' } };
    const position = positionArrondie(req.body?.latitude, req.body?.longitude);
    if (!position) return { statut: 400, corps: { erreur: 'position invalide' } };
    let point;
    try { point = await trouverCommune(position.latitude, position.longitude); } catch (e) {
      console.error(`commune du point : ${e.message}`);
      return { statut: 503, corps: { erreur: 'indisponible' } };
    }
    if (!point) return { commune: null };
    const { rows: [c] } = await base((q) => q.query('SELECT nom FROM app.commune_du_point($1)', [point.code_insee]));
    if (c) return { commune: { nom: c.nom, territoire: true } };
    const { rows: [ici] } = await base((q) => q.query('SELECT nom FROM commune WHERE id = app.commune()'));
    return { commune: { nom: point.nom, territoire: false, invitation: { page: pageProposer(), depuis: ici?.nom ?? null } } };
  }));

  // Commune d’un point (décision 0056) : demandée par le serveur à
  // geo.api.gouv.fr, jamais par le navigateur ; rien n’est enregistré. Une
  // panne rend 503 : le formulaire propose la liste, aucune commune devinée.
  router.get('/api/signalements/commune', parEtapes(async (base, req) => {
    const lat = Number(req.query.lat); const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
      return { statut: 400, corps: { erreur: 'position invalide' } };
    }
    if (!(await base((q) => limiteGeo(q, `${req.ip}|${req.adresse.commune_id}`)))) return { statut: 429, corps: { erreur: 'trop de demandes' } };
    let point;
    try { point = await trouverCommune(lat, lon); } catch (e) {
      console.error(`commune du point : ${e.message}`);
      return { statut: 503, corps: { erreur: 'indisponible' } };
    }
    if (!point) return { statut: 200, corps: { trouvee: false } };
    const { rows: [c] } = await base((q) => q.query('SELECT id, nom, servie, telephone, email FROM app.commune_du_point($1)', [point.code_insee]));
    if (!c) return { statut: 200, corps: { trouvee: true, territoire: false, nom: point.nom } };
    if (!c.servie) return { statut: 200, corps: { trouvee: true, territoire: true, servie: false, nom: c.nom, telephone: c.telephone, email: c.email } };
    return { statut: 200, corps: { trouvee: true, territoire: true, servie: true, id: c.id, nom: c.nom } };
  }));

  router.post('/api/signalements', async (req, res, next) => {
    const a = req.adresse;
    if (!a?.commune_id) return res.status(404).json({ erreur: 'adresse inconnue' });
    try {
      const l = lireSignalement(req.body ?? {});
      if (l.erreur) return res.status(400).json({ erreur: l.erreur });
      if (!(await tropHorsContexte(`${req.ip}|${l.donnees.commune ?? a.commune_id}`))) return res.status(429).json({ erreur: 'trop de signalements, réessayez plus tard' });
      const r = await creerSignalement(obtenirPool(), a, l.donnees, { stockage, envoyerMail });
      res.status(r.statut).set('Cache-Control', 'no-store').json(r.corps);
    } catch (e) {
      next(e);
    }
  });

  // Carte des signalements (décision 0040, comme MAT) : position, catégorie,
  // statut et date — rien qui désigne l’auteur ni ne décrive le lieu.
  router.get('/api/signalements/carte', avecCommune(async (q) => ({
    points: (await q.query('SELECT latitude, longitude, categorie, statut, cree_le::text AS cree_le FROM app.signalements_carte()')).rows,
  })));

  // Boîte à idées (décision 0040) : visibles tout de suite, votées, suivies par la mairie.
  router.get('/api/idees', avecCommune(async (q) => ({
    categories: CATEGORIES_IDEE, icones: ICONES_IDEE, statuts: STATUTS_IDEE,
    idees: (await q.query(`SELECT id, texte, categorie, statut, commentaire, votes, cree_le FROM idee
                            ORDER BY votes DESC, cree_le DESC LIMIT 200`)).rows,
  })));
  router.post('/api/idees', async (req, res, next) => {
    const a = req.adresse;
    if (!a?.commune_id) return res.status(404).json({ erreur: 'adresse inconnue' });
    try {
      const r = await withContext(obtenirPool(), { role: 'public', territoire: a.territoire_id, commune: a.commune_id }, async (q) => {
        const l = lireIdee(req.body);
        if (l.erreur) return { statut: 400, corps: { erreur: l.erreur } };
        if (await trop(q, req)) return { statut: 429, corps: { erreur: 'trop d’envois, réessayez plus tard' } };
        const { rows: [i] } = await q.query('INSERT INTO idee (territoire_id, commune_id, texte, categorie) VALUES ($1, $2, $3, $4) RETURNING id',
          [a.territoire_id, a.commune_id, l.idee.texte, l.idee.categorie]);
        return { statut: 201, corps: { id: i.id } };
      });
      // L’idée est enregistrée : l’e-mail à la mairie part ensuite (décision 0090).
      if (r.statut === 201) await prevenirIdee(obtenirPool(), a, r.corps.id, envoyerMail);
      res.status(r.statut).json(r.corps);
    } catch (e) {
      next(e);
    }
  });
  // « J’aime » (comme MAT) : +1 ou −1 sur une publication du territoire ;
  // l’appareil retient qu’il a aimé (aucun identifiant n’est envoyé).
  router.post('/api/publications/:id/jaime', avecCommune(async (q, req) => {
    if (!UUID.test(req.params.id) || typeof req.body?.aime !== 'boolean') return { statut: 400, corps: { erreur: 'aime (vrai ou faux) attendu' } };
    if (!(await limiteVotes(q, `${req.ip}|${req.adresse.commune_id}`))) return { statut: 429, corps: { erreur: 'trop de demandes, réessayez plus tard' } };
    const { rows: [r] } = await q.query('SELECT app.aimer_publication($1, $2) AS jaime', [req.params.id, req.body.aime]);
    return r.jaime === null ? { statut: 404, corps: { erreur: 'introuvable' } } : { statut: 200, corps: { jaime: r.jaime } };
  }));
  router.post('/api/idees/:id/vote', avecCommune(async (q, req) => {
    if (!UUID.test(req.params.id)) return { statut: 404, corps: { erreur: 'introuvable' } };
    if (!(await limiteVotes(q, `${req.ip}|${req.adresse.commune_id}`))) return { statut: 429, corps: { erreur: 'trop de votes, réessayez plus tard' } };
    const { rows: [r] } = await q.query('SELECT app.voter_idee($1) AS votes', [req.params.id]);
    return r.votes === null ? { statut: 404, corps: { erreur: 'introuvable' } } : { statut: 200, corps: { votes: r.votes } };
  }));

  // Fréquentation (décision 0040) : un compteur du jour, sans identifiant.
  router.post('/api/stats', avecCommune(async (q, req) => {
    if (typeof req.body?.cle !== 'string') return { statut: 400, corps: { erreur: 'clé attendue' } };
    if (!(await limiteStats(q, `${req.ip}|${req.adresse.commune_id}`))) return { statut: 429, corps: { erreur: 'trop de demandes' } };
    const { rows: [r] } = await q.query('SELECT app.compter($1) AS ok', [req.body.cle]);
    return r.ok ? { statut: 204, corps: {} } : { statut: 400, corps: { erreur: 'clé inconnue' } };
  }));

  // Suivi par jeton (dans le corps, jamais dans l’adresse) : vaut sur l’adresse
  // de la commune du signalement et sur celle de l’application qui l’a envoyé,
  // nulle part ailleurs (décision 0056).
  router.post('/api/signalements/suivi', avecCommune(async (q, req) => {
    const s = await suivre(q, req.body?.jeton);
    return s ? { statut: 200, corps: s } : { statut: 404, corps: { erreur: 'suivi introuvable' } };
  }));

  // MEL (T18) : FAQ commune → territoire → plateforme → arbre → cache → Mistral.
  router.get('/api/mel/arbre', avecCommune(async (q, _req, a) => {
    const { rows: [r] } = await q.query('SELECT arbre FROM mel_arbre WHERE commune_id = $1', [a.commune_id]);
    return { arbre: r?.arbre ?? null };
  }));

  // Questions communes rangées par catégorie, comme l’arbre de MAT (décision 0065).
  router.get('/api/mel/categories', avecCommune(async (q, _req, a) => {
    const { rows: [c] } = await q.query('SELECT nom FROM commune WHERE id = $1', [a.commune_id]);
    const { rows } = await q.query(
      `SELECT id, question, motif, reponse, categorie, icone FROM faq_entree WHERE active
        ORDER BY (commune_id IS NULL), (territoire_id IS NULL), priorite, maj_le DESC`,
    );
    return { categories: rangerParCategorie(rows, CATEGORIES_MEL, c?.nom ?? '') };
  }));

  router.post('/api/mel', async (req, res, next) => {
    const a = req.adresse;
    if (!a?.commune_id) return res.status(404).json({ erreur: 'adresse inconnue' });
    try {
      const l = lireQuestion(req.body);
      if (l.erreur) return res.status(400).json({ erreur: l.erreur });
      if (!(await limiteQuestions(`${req.ip}|${a.commune_id}`))) return res.status(429).json({ erreur: 'trop de questions, réessayez plus tard' });
      res.set('Cache-Control', 'no-store').json(await repondre(obtenirPool(), a, l.question, { ia, cache: cacheMel }));
    } catch (e) {
      next(e);
    }
  });

  return router;
}
