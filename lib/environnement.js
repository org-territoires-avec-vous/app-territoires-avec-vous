// Météo, vigilance, crues, risques et restrictions d’eau (BF-30, BF-32, BF-34 ; T15).
//
//   • meteo     : Open-Meteo, au point de la mairie (coordonnées de la commune) ;
//   • vigilance : Météo-France (flux DPVigilance), par département — l’adresse
//                 du flux et sa clé sont des variables d’environnement, sans
//                 défaut : absentes ⇒ source « non configurée ». Les CRUES sont
//                 le phénomène 4 de cette vigilance (données Vigicrues) ;
//   • risques   : Géorisques (GASPAR), par code INSEE ;
//   • eau       : VigiEau, au point de la mairie. Plusieurs zones (HTTP 409, ou
//                 plusieurs zones rendues) ⇒ renvoi vers vigieau.gouv.fr.
//
// Chaque source rend { donnees } ou lève une erreur : l’appelant affiche alors
// « indisponible », JAMAIS une valeur par défaut. Une mesure absente reste null
// (jamais 0). Aucun appel réseau en test : les sources sont injectées.
import { metNorwayVersOpenMeteo } from './met-norway.js';
import { creerSourcesEau, Masquee } from './eau-stations.js';
const DELAI_MS = 10_000;

export const LIBELLES = {
  meteo: 'Open-Meteo', vigilance: 'Vigilance Météo-France', risques: 'Géorisques', eau: 'VigiEau',
  cours_eau: 'Hub’Eau (hydrométrie)', nappe: 'Hub’Eau (piézométrie)',
};
export const COULEURS = { 1: 'vert', 2: 'jaune', 3: 'orange', 4: 'rouge' };
export const PHENOMENES = {
  1: 'vent violent', 2: 'pluie-inondation', 3: 'orages', 4: 'crues', 5: 'neige-verglas',
  6: 'canicule', 7: 'grand froid', 8: 'avalanches', 9: 'vagues-submersion',
};
export const GRAVITES_EAU = { 0: 'aucune restriction', 1: 'vigilance', 2: 'alerte', 3: 'alerte renforcée', 4: 'crise' };
const PHENOMENE_CRUES = 4;

export class NonConfiguree extends Error {}

const nombre = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const sansAccents = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const heureLocale = (v) => (typeof v === 'string' && /T\d{2}:\d{2}/.test(v) ? v.slice(v.indexOf('T') + 1, v.indexOf('T') + 6) : null);

// Date du jour à Paris (AAAA-MM-JJ).
export const jourDeParis = (d = new Date()) => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(d);

// Prévision résumée (cartes de l’accueil) : à partir d’aujourd’hui, 3 jours.
// La prévision détaillée commence la veille (past_days=1, comme MAT) : la
// veille est retirée ici, jamais présentée comme le jour même.
export function normaliserMeteo(r, maintenant = new Date()) {
  if (!r || typeof r !== 'object' || !r.current || !r.daily || !Array.isArray(r.daily.time)) throw new Error('météo : réponse mal formée');
  const c = r.current;
  const d = r.daily;
  const auj = jourDeParis(maintenant);
  return {
    actuel: { le: c.time ?? null, temperature: nombre(c.temperature_2m), code: nombre(c.weather_code), vent: nombre(c.wind_speed_10m) },
    jours: d.time.map((date, i) => ({
      date, code: nombre(d.weather_code?.[i]), min: nombre(d.temperature_2m_min?.[i]),
      max: nombre(d.temperature_2m_max?.[i]), pluie: nombre(d.precipitation_sum?.[i]),
      // Heure locale de Paris (« 2026-12-05T08:31 », timezone demandée) ; absente ⇒ null.
      lever: heureLocale(d.sunrise?.[i]), coucher: heureLocale(d.sunset?.[i]),
    })).filter((j) => typeof j.date !== 'string' || j.date >= auj).slice(0, 3),
  };
}

// Vigilance au format de la fenêtre météo de MAT (lib/meteo.js de MAT,
// extractDepartmentVigilance) : niveau le plus élevé des périodes en cours ou
// à venir dans les 36 h, début et fin du phénomène, texte du bulletin.
const LIBELLES_MAT = { 1: 'vent violent', 2: 'pluie-inondation', 3: 'orages', 4: 'crues', 5: 'neige-verglas', 6: 'canicule', 7: 'grand froid', 8: 'avalanches', 9: 'vagues-submersion' };
export function vigilanceMat(raw, departement, maintenant = new Date()) {
  const periodes = raw?.product?.periods;
  if (!Array.isArray(periodes)) throw new Error('vigilance : réponse mal formée');
  const dep = String(departement).trim();
  const memeDep = (x) => String(x) === dep || String(x) === dep.replace(/^0(?=\d$)/, '');
  const t = maintenant.getTime();
  const candidates = periodes.filter((p) => {
    const a = Date.parse(p.begin_validity_time); const b = Date.parse(p.end_validity_time);
    return Number.isFinite(a) && Number.isFinite(b) && ((t >= a && t <= b) || (a > t && a <= t + 36 * 3600_000));
  });
  const textes = (raw.product.text_bloc_items ?? []).filter((x) => memeDep(x.domain_id)).map((x) => x.text).filter(Boolean);
  let meilleur = null;
  for (const p of candidates) {
    const domaine = (p.timelaps?.domain_ids ?? []).find((d) => memeDep(d.domain_id));
    const items = domaine?.phenomenon_items ?? [];
    if (!items.length) continue;
    const principal = [...items].sort((a, b) => Number(b.phenomenon_max_color_id ?? b.color_id ?? 0) - Number(a.phenomenon_max_color_id ?? a.color_id ?? 0))[0];
    const niveau = Number(principal.phenomenon_max_color_id ?? principal.color_id ?? 1);
    if (meilleur && niveau <= meilleur.level) continue;
    let debut = p.begin_validity_time ?? null; let fin = p.end_validity_time ?? null;
    if (Array.isArray(principal.timelaps_items) && principal.timelaps_items.length) {
      const actifs = principal.timelaps_items.filter((x) => Number(x.color_id ?? 1) >= niveau && Date.parse(x.end_time ?? 0) > t)
        .sort((a, b) => Date.parse(a.begin_time) - Date.parse(b.begin_time));
      if (!actifs.length) continue;
      debut = actifs[0].begin_time ?? null; fin = actifs[actifs.length - 1].end_time ?? null;
    }
    const id = Number(principal.phenomenon_id ?? 0);
    const couleur = COULEURS[niveau] ?? 'vert';
    meilleur = {
      department_code: dep, level: niveau, color_label: couleur, phenomenon_id: id,
      phenomenon_label: LIBELLES_MAT[id] ?? 'phénomène météo', start: debut, end: fin,
      upcoming: Date.parse(p.begin_validity_time) > t, title: `${couleur} — ${LIBELLES_MAT[id] ?? 'phénomène météo'}`,
      main_text: textes[0] ?? '',
    };
  }
  return meilleur;
}

// Qualité de l’air et pollens (Open-Meteo Air Quality, comme MAT /env-local).
const LIBELLE_IQA = [[20, 'Bon'], [40, 'Moyen'], [60, 'Dégradé'], [80, 'Mauvais'], [100, 'Très mauvais'], [Infinity, 'Extrêmement mauvais']];
const LIBELLE_POLLEN = [[1, 'Nul'], [10, 'Très faible'], [50, 'Faible'], [100, 'Modéré'], [Infinity, 'Élevé']];
const palier = (v, t) => t.find(([max]) => v < max)[1];
export function normaliserAir(r) {
  const c = r?.current;
  if (!c || typeof c !== 'object') throw new Error('air : réponse mal formée');
  let aqi = null;
  if (nombre(c.european_aqi) !== null) {
    const subs = [['o3', 'Ozone (O₃)', c.european_aqi_ozone], ['pm25', 'Particules fines (PM2.5)', c.european_aqi_pm2_5], ['pm10', 'Particules (PM10)', c.european_aqi_pm10],
      ['no2', 'Dioxyde d’azote (NO₂)', c.european_aqi_nitrogen_dioxide], ['so2', 'Dioxyde de soufre (SO₂)', c.european_aqi_sulphur_dioxide]].filter((x) => nombre(x[2]) !== null);
    const dom = subs.length ? subs.reduce((a, b) => (b[2] > a[2] ? b : a)) : null;
    aqi = { valeur: Math.round(c.european_aqi), label: palier(c.european_aqi, LIBELLE_IQA), dominant: dom ? { code: dom[0], label: dom[1] } : null };
  }
  const pollens = ['alder_pollen', 'birch_pollen', 'grass_pollen', 'olive_pollen', 'ragweed_pollen', 'mugwort_pollen'].map((k) => nombre(c[k])).filter((v) => v !== null);
  const max = pollens.length ? Math.max(...pollens) : null;
  return { aqi, pollen: max === null ? null : { niveau: Math.round(max * 10) / 10, label: palier(max, LIBELLE_POLLEN) } };
}

// Paramètres de la prévision : ceux de MAT (une seule requête sert la carte de
// l’accueil et la fenêtre météo).
export const PARAMETRES_PREVISION = {
  current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,relative_humidity_2m,pressure_msl,precipitation,wind_gusts_10m',
  hourly: 'temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_direction_10m,relative_humidity_2m,wind_gusts_10m,surface_pressure',
  daily: 'weather_code,temperature_2m_max,temperature_2m_min,apparent_temperature_max,apparent_temperature_min,precipitation_sum,uv_index_max,sunrise,sunset,wind_direction_10m_dominant,wind_gusts_10m_max',
  past_days: '1', forecast_days: '10', timezone: 'Europe/Paris',
};

// Cache d’une lecture : frais pendant `ttl`, puis relu ; une lecture en échec
// (HTTP 429 d’Open-Meteo, panne) rend la dernière valeur réussie tant qu’elle
// a moins de `perime`, marquée périmée et datée — jamais une valeur inventée.
// Les lectures simultanées d’une même clé n’en font qu’une.
export function creerCacheLecture({ ttl, perime, maintenant = () => Date.now() }) {
  const m = new Map(); const enCours = new Map();
  return async (cle, lire) => {
    const t = maintenant();
    const e = m.get(cle);
    if (e && t - e.le < ttl) return { donnees: e.donnees, lu_le: new Date(e.le).toISOString(), stale: false };
    if (!enCours.has(cle)) enCours.set(cle, lire().finally(() => enCours.delete(cle)));
    try {
      const donnees = await enCours.get(cle);
      m.set(cle, { donnees, le: t });
      if (m.size > 2000) m.delete(m.keys().next().value);
      return { donnees, lu_le: new Date(t).toISOString(), stale: false };
    } catch (err) {
      if (e && t - e.le < perime) return { donnees: e.donnees, lu_le: new Date(e.le).toISOString(), stale: true };
      throw err;
    }
  };
}

// Vigilance du département pour la période en cours (format DPVigilance, celui
// que MAT lit en production). Rend le niveau maximal et les phénomènes ≥ jaune.
export function normaliserVigilance(raw, departement, maintenant = new Date()) {
  const periodes = raw?.product?.periods;
  if (!Array.isArray(periodes)) throw new Error('vigilance : réponse mal formée');
  const t = maintenant.getTime();
  const periode = periodes.find((p) => Date.parse(p.begin_validity_time) <= t && t <= Date.parse(p.end_validity_time));
  if (!periode) throw new Error('vigilance : aucune période en cours');
  const dep = String(departement).replace(/^0(?=\d[AB\d]?$)/, '');
  const domaine = (periode.timelaps?.domain_ids ?? []).find((d) => String(d.domain_id) === String(departement) || String(d.domain_id) === dep);
  if (!domaine) throw new Error(`vigilance : département ${departement} absent du flux`);
  const phenomenes = (domaine.phenomenon_items ?? []).map((p) => ({
    id: Number(p.phenomenon_id), niveau: Number(p.phenomenon_max_color_id ?? p.color_id),
  })).filter((p) => PHENOMENES[p.id] && COULEURS[p.niveau]);
  const niveau = Math.max(1, ...phenomenes.map((p) => p.niveau));
  const actifs = phenomenes.filter((p) => p.niveau >= 2).sort((a, b) => b.niveau - a.niveau)
    .map((p) => ({ phenomene: PHENOMENES[p.id], niveau: p.niveau, couleur: COULEURS[p.niveau] }));
  const crue = phenomenes.find((p) => p.id === PHENOMENE_CRUES);
  return {
    vigilance: { niveau, couleur: COULEURS[niveau], phenomenes: actifs.filter((p) => p.phenomene !== 'crues'), debut: periode.begin_validity_time, fin: periode.end_validity_time },
    // Crues : connues seulement si le flux porte le phénomène pour ce département.
    crues: crue ? { niveau: crue.niveau, couleur: COULEURS[crue.niveau] } : null,
  };
}

export function normaliserRisques(r) {
  const lignes = Array.isArray(r?.data) ? r.data : null;
  if (!lignes) throw new Error('risques : réponse mal formée');
  const libelles = new Set();
  for (const l of lignes) {
    for (const x of Array.isArray(l?.risques_detail) ? l.risques_detail : []) {
      const lib = typeof x?.libelle_risque_long === 'string' ? x.libelle_risque_long.trim() : '';
      if (lib) libelles.add(lib);
    }
  }
  return { risques: [...libelles].sort((a, b) => a.localeCompare(b, 'fr')) };
}

function graviteZone(z) {
  const s = sansAccents([z?.niveauGravite, z?.niveauAlerte, z?.niveau].filter(Boolean).join(' '));
  if (s.includes('crise')) return 4;
  if (s.includes('renforc')) return 3;
  if (s.includes('alerte')) return 2;
  if (s.includes('vigilance')) return 1;
  return 0;
}

// VigiEau : 409 = plusieurs zones au point interrogé ; tableau vide = aucune
// restriction (seul un tableau explicitement vide le dit).
export function normaliserEau(statut, corps) {
  const lien = 'https://vigieau.gouv.fr';
  if (statut === 409) return { niveau: null, libelle: null, plusieurs_zones: true, lien };
  if (statut < 200 || statut >= 300) throw new Error(`eau : HTTP ${statut}`);
  const zones = Array.isArray(corps) ? corps : Array.isArray(corps?.zones) ? corps.zones : null;
  if (!zones) throw new Error('eau : réponse mal formée');
  const niveaux = zones.map(graviteZone);
  const niveau = Math.max(0, ...niveaux);
  return { niveau, libelle: GRAVITES_EAU[niveau], plusieurs_zones: zones.length > 1, lien };
}

async function lire(f, url, nom, options = {}) {
  const r = await f(url, { signal: AbortSignal.timeout(DELAI_MS), headers: { accept: 'application/json', ...options.entetes } });
  if (options.brut) return { statut: r.status, corps: r.status >= 200 && r.status < 300 ? await r.json() : null };
  if (!r.ok) throw new Error(`${nom} : HTTP ${r.status}`);
  return r.json();
}

// Sources réelles. `c` : { code_insee, departement, latitude, longitude }.
export function creerSourcesEnvironnement({ fetch: f = globalThis.fetch, env = process.env, maintenant = () => Date.now() } = {}) {
  // Clé Open-Meteo (offre payante, adresse « customer-api ») : facultative.
  const meteoUrl = env.OPEN_METEO_URL || (env.OPEN_METEO_API_KEY ? 'https://customer-api.open-meteo.com/v1/forecast' : 'https://api.open-meteo.com/v1/forecast');
  const metUrl = env.MET_NORWAY_URL || 'https://api.met.no/weatherapi/locationforecast/2.0/complete';
  const airUrl = env.OPEN_METEO_AIR_URL || 'https://air-quality-api.open-meteo.com/v1/air-quality';
  const geoUrl = env.GEO_API_URL || 'https://geo.api.gouv.fr';
  // Open-Meteo répond 429 quand l’adresse IP de l’hébergeur dépasse son quota
  // (hébergement mutualisé) : une lecture par commune toutes les 30 minutes au
  // plus, et la dernière réussie (6 h au plus) en cas d’échec.
  const cachePrevision = creerCacheLecture({ ttl: 30 * 60_000, perime: 6 * 3600_000, maintenant });
  const cacheAir = creerCacheLecture({ ttl: 60 * 60_000, perime: 6 * 3600_000, maintenant });
  const cacheVigilance = creerCacheLecture({ ttl: 15 * 60_000, perime: 60 * 60_000, maintenant });
  const departements = new Map();
  const prevision = (c) => {
    const p = point(c);
    const q = new URLSearchParams({ latitude: p.lat, longitude: p.lon, ...PARAMETRES_PREVISION, ...(env.OPEN_METEO_API_KEY ? { apikey: env.OPEN_METEO_API_KEY } : {}) });
    return cachePrevision(`${p.lat},${p.lon}`, async () => {
      try {
        return { ...(await lire(f, `${meteoUrl}?${q}`, 'météo')), source: 'Open-Meteo' };
      } catch (e) {
        // Repli : MET Norway (identification exigée par ses conditions d’usage).
        console.error(`${e.message} : repli sur MET Norway`);
        const lat = Number(p.lat).toFixed(4); const lon = Number(p.lon).toFixed(4);
        const raw = await lire(f, `${metUrl}?${new URLSearchParams({ lat, lon })}`, 'météo (MET Norway)',
          { entetes: { 'user-agent': 'TerritoiresAvecVous/1.0 github.com/org-territoires-avec-vous' } });
        return metNorwayVersOpenMeteo(raw, lat, lon);
      }
    });
  };
  const fluxVigilance = () => {
    if (!env.METEOFRANCE_VIGILANCE_URL) throw new NonConfiguree('METEOFRANCE_VIGILANCE_URL absente');
    return cacheVigilance('flux', () => lire(f, env.METEOFRANCE_VIGILANCE_URL, 'vigilance',
      { entetes: env.METEOFRANCE_API_TOKEN ? { apikey: env.METEOFRANCE_API_TOKEN } : {} }));
  };
  const risquesUrl = env.GEORISQUES_API_URL || 'https://georisques.gouv.fr/api/v1/gaspar/risques';
  const eauUrl = env.VIGIEAU_API_URL || 'https://api.vigieau.gouv.fr/api/zones';
  const point = (c) => {
    if (c.latitude === null || c.longitude === null) throw new Error('coordonnées de la mairie inconnues');
    return { lat: String(c.latitude), lon: String(c.longitude) };
  };
  // Cours d’eau et nappe (décision 0069) : stations choisies par la mairie ou
  // la plus proche de la mairie avec des relevés récents.
  const eauStations = creerSourcesEau({
    lire: (url, nom) => lire(f, url, nom), env, maintenant,
    cache: (o) => creerCacheLecture({ ...o, maintenant }),
  });
  return {
    ...eauStations,
    // Sans flux Météo-France, aucune alerte ne partira : la page doit le dire (décision 0093).
    alertesVigilance: Boolean(env.METEOFRANCE_VIGILANCE_URL),
    async meteo(c) {
      return normaliserMeteo((await prevision(c)).donnees, new Date(maintenant()));
    },
    // Fenêtre météo de MAT : prévision complète, datée, éventuellement périmée.
    prevision,
    async air(c) {
      const p = point(c);
      const q = new URLSearchParams({ latitude: p.lat, longitude: p.lon, timezone: 'Europe/Paris',
        current: 'european_aqi,european_aqi_ozone,european_aqi_pm2_5,european_aqi_pm10,european_aqi_nitrogen_dioxide,european_aqi_sulphur_dioxide,alder_pollen,birch_pollen,grass_pollen,olive_pollen,ragweed_pollen,mugwort_pollen' });
      return normaliserAir((await cacheAir(`${p.lat},${p.lon}`, () => lire(f, `${airUrl}?${q}`, 'air'))).donnees);
    },
    async vigilanceMat(c) {
      if (!c.departement) throw new Error('département inconnu');
      return vigilanceMat((await fluxVigilance()).donnees, c.departement, new Date(maintenant()));
    },
    async departement(code) {
      if (!/^[0-9][0-9AB][0-9]?$/.test(String(code ?? ''))) throw new Error('département inconnu');
      if (!departements.has(code)) departements.set(code, lire(f, `${geoUrl}/departements/${code}?fields=nom`, 'département').then((r) => {
        if (typeof r?.nom !== 'string') throw new Error('département : réponse mal formée');
        return r.nom;
      }).catch((e) => { departements.delete(code); throw e; }));
      return departements.get(code);
    },
    async vigilance(c) {
      if (!c.departement) throw new Error('département inconnu');
      return normaliserVigilance((await fluxVigilance()).donnees, c.departement.trim(), new Date(maintenant()));
    },
    async risques(c) {
      return normaliserRisques(await lire(f, `${risquesUrl}?${new URLSearchParams({ code_insee: c.code_insee })}`, 'risques'));
    },
    async eau(c) {
      const p = point(c);
      const q = new URLSearchParams({ lon: p.lon, lat: p.lat, commune: c.code_insee, profil: 'particulier' });
      const { statut, corps } = await lire(f, `${eauUrl}?${q}`, 'eau', { brut: true });
      return normaliserEau(statut, corps);
    },
  };
}

// Durée de cache par source (succès) ; un échec est gardé 5 minutes, pour ne
// pas solliciter une source en panne à chaque visite.
// Cours d’eau et nappe ont leur propre cache (lib/eau-stations.js) : 5 minutes ici.
export const DUREES = { meteo: 30, vigilance: 15, risques: 24 * 60, eau: 60, cours_eau: 5, nappe: 5 };
const ECHEC_MIN = 5;

// Cache par commune et par source, en mémoire (décision 0009 : pas de Redis requis).
export function creerEnvironnement(sources, { maintenant = () => Date.now() } = {}) {
  const cache = new Map();
  async function source(nom, c) {
    // Le choix de station de la mairie fait partie de la clé : le changer se voit tout de suite.
    const cle = `${c.id}|${nom}|${c.station_hydro ?? ''}|${c.station_nappe ?? ''}`;
    const t = maintenant();
    const e = cache.get(cle);
    if (e && e.expire > t) return e.valeur;
    let valeur;
    try {
      valeur = { etat: 'ok', lu_le: new Date(t).toISOString(), donnees: await sources[nom](c) };
    } catch (err) {
      valeur = err instanceof Masquee ? { etat: 'masquee' }
        : err instanceof NonConfiguree ? { etat: 'non_configuree', source: LIBELLES[nom] }
          : { etat: 'indisponible', source: LIBELLES[nom] };
      if (!(err instanceof NonConfiguree) && !(err instanceof Masquee)) console.error(`environnement ${nom} (${c.code_insee}) : ${err.message}`);
    }
    cache.set(cle, { valeur, expire: t + (['ok', 'masquee'].includes(valeur.etat) ? DUREES[nom] : ECHEC_MIN) * 60_000 });
    if (cache.size > 5000) for (const [k, v] of cache) if (v.expire <= t) cache.delete(k);
    return valeur;
  }
  return async (c) => {
    const [meteo, vigilance, risques, eau, coursEau, nappe] = await Promise.all(['meteo', 'vigilance', 'risques', 'eau', 'cours_eau', 'nappe'].map((n) => source(n, c)));
    // Les crues viennent du flux de vigilance : même état que lui.
    const crues = vigilance.etat === 'ok'
      ? (vigilance.donnees.crues ? { ...vigilance, donnees: vigilance.donnees.crues } : { etat: 'indisponible', source: LIBELLES.vigilance })
      : vigilance;
    const vig = vigilance.etat === 'ok' ? { ...vigilance, donnees: vigilance.donnees.vigilance } : vigilance;
    return { meteo, vigilance: vig, crues, risques, eau, cours_eau: coursEau, nappe };
  };
}
