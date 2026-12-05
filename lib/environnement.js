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
const DELAI_MS = 10_000;

export const LIBELLES = {
  meteo: 'Open-Meteo', vigilance: 'Vigilance Météo-France', risques: 'Géorisques', eau: 'VigiEau',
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

export function normaliserMeteo(r) {
  if (!r || typeof r !== 'object' || !r.current || !r.daily || !Array.isArray(r.daily.time)) throw new Error('météo : réponse mal formée');
  const c = r.current;
  const d = r.daily;
  return {
    actuel: { le: c.time ?? null, temperature: nombre(c.temperature_2m), code: nombre(c.weather_code), vent: nombre(c.wind_speed_10m) },
    jours: d.time.map((date, i) => ({
      date, code: nombre(d.weather_code?.[i]), min: nombre(d.temperature_2m_min?.[i]),
      max: nombre(d.temperature_2m_max?.[i]), pluie: nombre(d.precipitation_sum?.[i]),
      // Heure locale de Paris (« 2026-12-05T08:31 », timezone demandée) ; absente ⇒ null.
      lever: heureLocale(d.sunrise?.[i]), coucher: heureLocale(d.sunset?.[i]),
    })),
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
export function creerSourcesEnvironnement({ fetch: f = globalThis.fetch, env = process.env } = {}) {
  const meteoUrl = env.OPEN_METEO_URL || 'https://api.open-meteo.com/v1/forecast';
  const risquesUrl = env.GEORISQUES_API_URL || 'https://georisques.gouv.fr/api/v1/gaspar/risques';
  const eauUrl = env.VIGIEAU_API_URL || 'https://api.vigieau.gouv.fr/api/zones';
  const point = (c) => {
    if (c.latitude === null || c.longitude === null) throw new Error('coordonnées de la mairie inconnues');
    return { lat: String(c.latitude), lon: String(c.longitude) };
  };
  return {
    async meteo(c) {
      const p = point(c);
      const q = new URLSearchParams({
        latitude: p.lat, longitude: p.lon, timezone: 'Europe/Paris', forecast_days: '3',
        current: 'temperature_2m,weather_code,wind_speed_10m',
        daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,sunrise,sunset',
      });
      return normaliserMeteo(await lire(f, `${meteoUrl}?${q}`, 'météo'));
    },
    async vigilance(c) {
      if (!env.METEOFRANCE_VIGILANCE_URL) throw new NonConfiguree('METEOFRANCE_VIGILANCE_URL absente');
      if (!c.departement) throw new Error('département inconnu');
      const raw = await lire(f, env.METEOFRANCE_VIGILANCE_URL, 'vigilance',
        { entetes: env.METEOFRANCE_API_TOKEN ? { apikey: env.METEOFRANCE_API_TOKEN } : {} });
      return normaliserVigilance(raw, c.departement.trim());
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
export const DUREES = { meteo: 30, vigilance: 15, risques: 24 * 60, eau: 60 };
const ECHEC_MIN = 5;

// Cache par commune et par source, en mémoire (décision 0009 : pas de Redis requis).
export function creerEnvironnement(sources, { maintenant = () => Date.now() } = {}) {
  const cache = new Map();
  async function source(nom, c) {
    const cle = `${c.id}|${nom}`;
    const t = maintenant();
    const e = cache.get(cle);
    if (e && e.expire > t) return e.valeur;
    let valeur;
    try {
      valeur = { etat: 'ok', lu_le: new Date(t).toISOString(), donnees: await sources[nom](c) };
    } catch (err) {
      valeur = err instanceof NonConfiguree
        ? { etat: 'non_configuree', source: LIBELLES[nom] }
        : { etat: 'indisponible', source: LIBELLES[nom] };
      if (!(err instanceof NonConfiguree)) console.error(`environnement ${nom} (${c.code_insee}) : ${err.message}`);
    }
    cache.set(cle, { valeur, expire: t + (valeur.etat === 'ok' ? DUREES[nom] : ECHEC_MIN) * 60_000 });
    if (cache.size > 5000) for (const [k, v] of cache) if (v.expire <= t) cache.delete(k);
    return valeur;
  }
  return async (c) => {
    const [meteo, vigilance, risques, eau] = await Promise.all(['meteo', 'vigilance', 'risques', 'eau'].map((n) => source(n, c)));
    // Les crues viennent du flux de vigilance : même état que lui.
    const crues = vigilance.etat === 'ok'
      ? (vigilance.donnees.crues ? { ...vigilance, donnees: vigilance.donnees.crues } : { etat: 'indisponible', source: LIBELLES.vigilance })
      : vigilance;
    const vig = vigilance.etat === 'ok' ? { ...vigilance, donnees: vigilance.donnees.vigilance } : vigilance;
    return { meteo, vigilance: vig, crues, risques, eau };
  };
}
