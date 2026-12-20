// Cours d’eau et nappe de la carte « 💧 Eau » (décision 0069), au modèle de MAT
// (js/mat-eau8.js), sans aucune station écrite dans le code : MAT avait en dur
// la Loire à Meung et le piézomètre de Saint-Cyr-en-Val, TAV choisit.
//
//   • choix AUTOMATIQUE : la station la plus proche de la mairie qui a des
//     relevés récents (hauteur d’eau de moins de 48 h, nappe mesurée depuis
//     moins de 60 jours). Un ruisseau peut donc passer avant la Loire : c’est
//     le prix du réglage par défaut, la mairie corrige dans sa console ;
//   • choix de la MAIRIE (`commune_preference.station_hydro` / `station_nappe`),
//     ou « aucune » : la ligne disparaît (pas de cours d’eau qui ait du sens).
//
// Sources : Hub’Eau, API publiques de l’OFB (hydrométrie : données Vigicrues /
// HydroPortail ; piézométrie : ADES). Une réponse inattendue ⇒ erreur, donc
// « indisponible » : jamais une hauteur inventée.
// ⚠️ hubeau.eaufrance.fr est injoignable depuis l’environnement de dev :
// formats relevés sur la documentation et le code de MAT, à vérifier en recette.

export const RAYON_HYDRO_KM = 20;
export const RAYON_NAPPE_KM = 30;
export const FRAICHEUR_HYDRO_H = 48;
export const FRAICHEUR_NAPPE_J = 60;
const MAX_ESSAIS_HYDRO = 6;
export const AUCUNE = 'aucune';
// Codes : station hydrométrique (10 caractères, ex. K4414010 + 2) et code BSS
// d’un piézomètre (ancien « 03983X0267/PZ3 » ou nouveau « BSS001ABCD »).
export const CODE_HYDRO = /^[A-Z0-9]{8,12}$/;
export const CODE_BSS = /^[0-9A-Z][0-9A-Z/._-]{5,29}$/;

export class Masquee extends Error {}

const nombre = (v) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const texte = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function distanceKm(lat1, lon1, lat2, lon2) {
  const r = (x) => (x * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}
const arrondi = (km) => Math.round(km * 10) / 10;

// Référentiel des stations hydrométriques (Hub’Eau v2), triées par distance.
export function normaliserStationsHydro(r, lat, lon) {
  if (!Array.isArray(r?.data)) throw new Error('stations hydrométriques : réponse mal formée');
  return r.data.map((s) => {
    const code = texte(s.code_station); const la = nombre(s.latitude_station); const lo = nombre(s.longitude_station);
    if (!code || !CODE_HYDRO.test(code) || la === null || lo === null) return null;
    return {
      code, nom: texte(s.libelle_station) ?? code, cours_eau: texte(s.libelle_cours_eau),
      commune: texte(s.libelle_commune), distance_km: arrondi(distanceKm(lat, lon, la, lo)),
    };
  }).filter(Boolean).sort((a, b) => a.distance_km - b.distance_km);
}

// Hauteurs en temps réel (observations_tr, grandeur H, résultat en millimètres),
// la plus récente d’abord. Rend la dernière et celle d’environ 3 h avant
// (tendance, comme l’humidité de MAT).
export function normaliserHauteurs(r) {
  if (!Array.isArray(r?.data)) throw new Error('hauteurs : réponse mal formée');
  const obs = r.data
    .filter((o) => (o.grandeur_hydro ?? 'H') === 'H')
    .map((o) => ({ le: texte(o.date_obs), mm: nombre(o.resultat_obs) }))
    .filter((o) => o.le && Number.isFinite(Date.parse(o.le)) && o.mm !== null)
    .sort((a, b) => Date.parse(b.le) - Date.parse(a.le));
  if (!obs.length) throw new Error('hauteurs : aucun relevé');
  const t0 = Date.parse(obs[0].le);
  const avant = obs.find((o) => t0 - Date.parse(o.le) >= 3 * 3600_000) ?? null;
  const m = (o) => Math.round(o.mm / 10) / 100;
  return { hauteur_m: m(obs[0]), le: obs[0].le, avant: avant ? { hauteur_m: m(avant), le: avant.le } : null };
}

// Piézomètres (Hub’Eau niveaux_nappes v1) : coordonnées x / y en WGS84, ou la
// géométrie GeoJSON ; « date_fin_mesure » = dernier relevé connu.
export function normaliserStationsNappe(r, lat, lon) {
  if (!Array.isArray(r?.data)) throw new Error('piézomètres : réponse mal formée');
  return r.data.map((s) => {
    const code = texte(s.code_bss);
    const g = Array.isArray(s.geometry?.coordinates) ? s.geometry.coordinates : [];
    const lo = nombre(s.x) ?? nombre(g[0]); const la = nombre(s.y) ?? nombre(g[1]);
    if (!code || !CODE_BSS.test(code) || la === null || lo === null) return null;
    return { code, commune: texte(s.nom_commune), dernier_releve: texte(s.date_fin_mesure), distance_km: arrondi(distanceKm(lat, lon, la, lo)) };
  }).filter(Boolean).sort((a, b) => a.distance_km - b.distance_km);
}

// Niveau de la nappe, calcul de MAT (_fetchNappe) : position du dernier relevé
// entre le plus bas et le plus haut de l’année écoulée (365 mesures), tendance
// sur le relevé précédent (± 3 cm). Moins de deux mesures distinctes : on ne
// peut pas situer le niveau ⇒ erreur (MAT affichait alors 50 %, une valeur inventée).
export function normaliserNappe(r) {
  if (!Array.isArray(r?.data)) throw new Error('nappe : réponse mal formée');
  const obs = r.data.map((o) => ({ le: texte(o.date_mesure), n: nombre(o.niveau_nappe_eau) }))
    .filter((o) => o.le && o.n !== null).sort((a, b) => (a.le < b.le ? 1 : -1));
  if (!obs.length) throw new Error('nappe : aucun relevé');
  const h = obs.map((o) => o.n);
  const min = Math.min(...h); const max = Math.max(...h);
  if (max === min) throw new Error('nappe : historique insuffisant');
  const pct = Math.round(((obs[0].n - min) / (max - min)) * 100);
  const libelle = pct >= 75 ? 'Haut' : pct >= 50 ? 'Normal' : pct >= 25 ? 'Bas' : 'Très bas';
  let tendance = null;
  if (obs.length > 1) {
    const d = obs[0].n - obs[1].n;
    tendance = d > 0.03 ? 'hausse' : d < -0.03 ? 'baisse' : 'stable';
  }
  return { pct, libelle, tendance, le: obs[0].le.slice(0, 10) };
}

// Sources réelles. `lire(url, nom)` : lecture JSON avec délai (lib/environnement.js).
export function creerSourcesEau({ lire, env = process.env, maintenant = () => Date.now(), cache }) {
  const base = (env.HUBEAU_API_URL || 'https://hubeau.eaufrance.fr/api').replace(/\/$/, '');
  const choix = cache({ ttl: 24 * 3600_000, perime: 7 * 24 * 3600_000 });
  const lecturesHydro = cache({ ttl: 30 * 60_000, perime: 6 * 3600_000 });
  const lecturesNappe = cache({ ttl: 6 * 3600_000, perime: 48 * 3600_000 });
  const centre = (c) => {
    if (c.latitude === null || c.longitude === null || c.latitude === undefined) throw new Error('coordonnées de la mairie inconnues');
    return { lat: Number(c.latitude), lon: Number(c.longitude) };
  };
  const q = (o) => new URLSearchParams(o).toString();

  const stationsHydro = ({ lat, lon }, extra = {}) => lire(`${base}/v2/hydrometrie/referentiel/stations?${q({
    latitude: lat.toFixed(4), longitude: lon.toFixed(4), distance: String(RAYON_HYDRO_KM), en_service: 'true', format: 'json', size: '50',
    fields: 'code_station,libelle_station,libelle_cours_eau,libelle_commune,latitude_station,longitude_station', ...extra,
  })}`, 'stations hydrométriques').then((r) => normaliserStationsHydro(r, lat, lon));
  const hauteurs = (code, size = 200) => lire(`${base}/v2/hydrometrie/observations_tr?${q({
    code_entite: code, grandeur_hydro: 'H', sort: 'desc', size: String(size), format: 'json',
  })}`, 'hauteurs').then(normaliserHauteurs);
  const stationsNappe = ({ lat, lon }) => {
    const dLat = RAYON_NAPPE_KM / 111; const dLon = RAYON_NAPPE_KM / (111 * Math.cos((lat * Math.PI) / 180));
    return lire(`${base}/v1/niveaux_nappes/stations?${q({
      bbox: [lon - dLon, lat - dLat, lon + dLon, lat + dLat].map((x) => x.toFixed(4)).join(','), format: 'json', size: '200',
    })}`, 'piézomètres').then((r) => normaliserStationsNappe(r, lat, lon).filter((s) => s.distance_km <= RAYON_NAPPE_KM));
  };
  const recent = (s) => {
    const t = Date.parse(s.dernier_releve ?? '');
    return Number.isFinite(t) && maintenant() - t <= FRAICHEUR_NAPPE_J * 86400_000;
  };
  const hydroRecente = (h) => maintenant() - Date.parse(h.le) <= FRAICHEUR_HYDRO_H * 3600_000;

  // La plus proche ayant des relevés récents ; aucune ⇒ erreur (« indisponible »).
  async function hydroAuto(p) {
    const proches = await stationsHydro(p);
    for (const s of proches.slice(0, MAX_ESSAIS_HYDRO)) {
      try {
        if (hydroRecente(await hauteurs(s.code, 1))) return s;
      } catch { /* station sans relevé temps réel : la suivante */ }
    }
    throw new Error(`aucune station hydrométrique avec relevé récent à moins de ${RAYON_HYDRO_KM} km`);
  }
  async function nappeAuto(p) {
    const s = (await stationsNappe(p)).find(recent);
    if (!s) throw new Error(`aucun piézomètre mesuré depuis ${FRAICHEUR_NAPPE_J} jours à moins de ${RAYON_NAPPE_KM} km`);
    return s;
  }

  return {
    async cours_eau(c) {
      if (c.station_hydro === AUCUNE) throw new Masquee();
      const p = centre(c);
      let station;
      if (c.station_hydro) {
        // Choisie par la mairie : on relit son nom au référentiel (sans rayon).
        const r = await lire(`${base}/v2/hydrometrie/referentiel/stations?${q({ code_station: c.station_hydro, format: 'json' })}`, 'station hydrométrique');
        station = normaliserStationsHydro(r, p.lat, p.lon)[0] ?? { code: c.station_hydro, nom: c.station_hydro, cours_eau: null, commune: null, distance_km: null };
      } else {
        station = (await choix(`hydro|${c.id}|${p.lat},${p.lon}`, () => hydroAuto(p))).donnees;
      }
      const l = await lecturesHydro(station.code, () => hauteurs(station.code));
      return { station, choisie: c.station_hydro ? 'mairie' : 'auto', ...l.donnees };
    },
    async nappe(c) {
      if (c.station_nappe === AUCUNE) throw new Masquee();
      const p = centre(c);
      let station;
      if (c.station_nappe) {
        const r = await lire(`${base}/v1/niveaux_nappes/stations?${q({ code_bss: c.station_nappe, format: 'json' })}`, 'piézomètre');
        station = normaliserStationsNappe(r, p.lat, p.lon)[0] ?? { code: c.station_nappe, commune: null, dernier_releve: null, distance_km: null };
      } else {
        station = (await choix(`nappe|${c.id}|${p.lat},${p.lon}`, () => nappeAuto(p))).donnees;
      }
      const l = await lecturesNappe(station.code, () => lire(`${base}/v1/niveaux_nappes/chroniques?${q({
        code_bss: station.code, sort: 'desc', size: '365', format: 'json',
      })}`, 'nappe').then(normaliserNappe));
      return { station, choisie: c.station_nappe ? 'mairie' : 'auto', ...l.donnees };
    },
    // Console de la mairie : stations proches à choisir, et le choix automatique du moment.
    async stationsEau(c) {
      const p = centre(c);
      const essai = (pr) => pr.then((v) => v, () => null);
      const [hydro, nappe, autoH, autoN] = await Promise.all([
        essai(stationsHydro(p)), essai(stationsNappe(p)),
        essai(choix(`hydro|${c.id}|${p.lat},${p.lon}`, () => hydroAuto(p)).then((x) => x.donnees.code)),
        essai(choix(`nappe|${c.id}|${p.lat},${p.lon}`, () => nappeAuto(p)).then((x) => x.donnees.code)),
      ]);
      return {
        hydro: hydro?.slice(0, 20) ?? null, nappe: nappe?.filter(recent).slice(0, 20) ?? null,
        auto: { hydro: autoH, nappe: autoN },
      };
    },
  };
}
