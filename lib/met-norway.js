// Repli de la prévision météo (décision 0043) : MET Norway (service météo
// public norvégien, licence CC BY 4.0, sans clé), quand Open-Meteo refuse
// l’hébergeur (HTTP 429 : quota de l’adresse IP partagée). La réponse est mise
// au format d’Open-Meteo que lit la fenêtre de MAT ; ce que MET Norway ne
// fournit pas (rafales, risque de pluie, UV réel) reste nul, jamais inventé.
// Lever et coucher du soleil : calculés (algorithme de la NOAA), pas estimés.

const PARIS = 'Europe/Paris';
const fmt = new Intl.DateTimeFormat('fr-CA', { timeZone: PARIS, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
// Heure locale de Paris au format d’Open-Meteo (« 2026-12-06T19:00 »).
export function heureParis(iso) {
  const p = Object.fromEntries(fmt.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// Pictogrammes MET Norway → codes météo OMM (ceux d’Open-Meteo).
const CODES = {
  clearsky: 0, fair: 1, partlycloudy: 2, cloudy: 3, fog: 45,
  lightrain: 61, rain: 63, heavyrain: 65, lightrainshowers: 80, rainshowers: 81, heavyrainshowers: 82,
  lightsleet: 66, sleet: 67, heavysleet: 67, lightsleetshowers: 80, sleetshowers: 81, heavysleetshowers: 82,
  lightsnow: 71, snow: 73, heavysnow: 75, lightsnowshowers: 85, snowshowers: 85, heavysnowshowers: 86,
};
export function codeOmm(symbole) {
  if (typeof symbole !== 'string') return null;
  const s = symbole.replace(/_(day|night|polartwilight)$/, '');
  if (s.includes('thunder')) return 95;
  return CODES[s] ?? null;
}

// Lever / coucher (NOAA, précision de l’ordre de la minute), heure de Paris.
export function soleil(date, lat, lon) {
  const rad = Math.PI / 180;
  const j = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), 12) / 86400000 + 2440587.5;
  const n = Math.round(j - 2451545 + 0.0008 - lon / 360);
  const m = (357.5291 + 0.98560028 * (n - lon / 360)) % 360;
  const c = 1.9148 * Math.sin(m * rad) + 0.02 * Math.sin(2 * m * rad) + 0.0003 * Math.sin(3 * m * rad);
  const l = (m + c + 180 + 102.9372) % 360;
  const transit = 2451545 + n - lon / 360 + 0.0053 * Math.sin(m * rad) - 0.0069 * Math.sin(2 * l * rad);
  const decl = Math.asin(Math.sin(l * rad) * Math.sin(23.44 * rad));
  const cosH = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(decl)) / (Math.cos(lat * rad) * Math.cos(decl));
  if (cosH < -1 || cosH > 1) return { lever: null, coucher: null };
  const h = Math.acos(cosH) / rad / 360;
  const iso = (jd) => new Date((jd - 2440587.5) * 86400000).toISOString();
  return { lever: heureParis(iso(transit - h)), coucher: heureParis(iso(transit + h)) };
}

const kmh = (v) => (typeof v === 'number' ? Math.round(v * 36) / 10 : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function metNorwayVersOpenMeteo(raw, lat, lon) {
  const serie = raw?.properties?.timeseries;
  if (!Array.isArray(serie) || !serie.length) throw new Error('météo (MET Norway) : réponse mal formée');
  const hourly = { time: [], temperature_2m: [], apparent_temperature: [], precipitation_probability: [], precipitation: [], weather_code: [],
    wind_speed_10m: [], wind_direction_10m: [], relative_humidity_2m: [], wind_gusts_10m: [], surface_pressure: [] };
  const jours = new Map();
  const jour = (d) => {
    if (!jours.has(d)) jours.set(d, { max: null, min: null, pluie: null, codes: [], vents: [] });
    return jours.get(d);
  };
  serie.forEach((x, i) => {
    const det = x.data?.instant?.details ?? {};
    const local = heureParis(x.time);
    // Échéance horaire : celle qui porte « next_1_hours » (les suivantes vont de 6 h en 6 h).
    const horaire = Boolean(x.data?.next_1_hours);
    const pas = i + 1 < serie.length ? (Date.parse(serie[i + 1].time) - Date.parse(x.time)) / 3600000 : (horaire ? 1 : 6);
    const suite = horaire && pas <= 1 ? x.data.next_1_hours : (x.data?.next_6_hours ?? x.data?.next_1_hours);
    const code = codeOmm(suite?.summary?.symbol_code ?? x.data?.next_6_hours?.summary?.symbol_code);
    const pluie = num(suite?.details?.precipitation_amount);
    const j = jour(local.slice(0, 10));
    for (const t of [num(det.air_temperature), num(x.data?.next_6_hours?.details?.air_temperature_max), num(x.data?.next_6_hours?.details?.air_temperature_min)]) {
      if (t === null) continue;
      j.max = j.max === null ? t : Math.max(j.max, t); j.min = j.min === null ? t : Math.min(j.min, t);
    }
    if (pluie !== null) j.pluie = Math.round(((j.pluie ?? 0) + pluie) * 10) / 10;
    const h = +local.slice(11, 13);
    if (code !== null && h >= 6 && h <= 21) j.codes.push(code);
    if (num(det.wind_from_direction) !== null) j.vents.push(det.wind_from_direction);
    if (horaire) {
      hourly.time.push(local); hourly.temperature_2m.push(num(det.air_temperature)); hourly.apparent_temperature.push(num(det.apparent_air_temperature));
      hourly.precipitation_probability.push(null); hourly.precipitation.push(num(x.data.next_1_hours?.details?.precipitation_amount)); hourly.weather_code.push(code);
      hourly.wind_speed_10m.push(kmh(det.wind_speed)); hourly.wind_direction_10m.push(num(det.wind_from_direction));
      hourly.relative_humidity_2m.push(num(det.relative_humidity)); hourly.wind_gusts_10m.push(null); hourly.surface_pressure.push(null);
    }
  });
  const premier = serie[0].data?.instant?.details ?? {};
  const daily = { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], apparent_temperature_max: [], apparent_temperature_min: [],
    precipitation_sum: [], uv_index_max: [], sunrise: [], sunset: [], wind_direction_10m_dominant: [], wind_gusts_10m_max: [] };
  const premierJour = heureParis(serie[0].time).slice(0, 10);
  for (const [d, j] of jours) {
    // Un jour sans aucune échéance de journée (fin de série) n’est pas un jour : écarté.
    if (d !== premierJour && !j.codes.length) continue;
    const s = soleil(d, Number(lat), Number(lon));
    daily.time.push(d); daily.weather_code.push(j.codes.length ? Math.max(...j.codes) : null);
    daily.temperature_2m_max.push(j.max); daily.temperature_2m_min.push(j.min);
    daily.apparent_temperature_max.push(null); daily.apparent_temperature_min.push(null);
    daily.precipitation_sum.push(j.pluie); daily.uv_index_max.push(null);
    daily.sunrise.push(s.lever); daily.sunset.push(s.coucher);
    daily.wind_direction_10m_dominant.push(j.vents.length ? j.vents[Math.floor(j.vents.length / 2)] : null); daily.wind_gusts_10m_max.push(null);
  }
  return {
    latitude: Number(lat), longitude: Number(lon), timezone: PARIS, source: 'MET Norway',
    current: {
      time: heureParis(serie[0].time), temperature_2m: num(premier.air_temperature), apparent_temperature: num(premier.apparent_air_temperature),
      weather_code: codeOmm(serie[0].data?.next_1_hours?.summary?.symbol_code), wind_speed_10m: kmh(premier.wind_speed),
      wind_direction_10m: num(premier.wind_from_direction), relative_humidity_2m: num(premier.relative_humidity),
      pressure_msl: num(premier.air_pressure_at_sea_level), precipitation: num(serie[0].data?.next_1_hours?.details?.precipitation_amount), wind_gusts_10m: null,
    },
    hourly, daily,
  };
}
