// Réponses des sources de T15 (formats réels, données fictives) et sources
// injectables : aucun appel réseau en test (la CI n’est pas un habitant).
import { normaliserAir, normaliserEau, normaliserMeteo, normaliserRisques, normaliserVigilance, vigilanceMat, NonConfiguree } from '../../lib/environnement.js';
import { normaliserHauteurs, normaliserNappe, normaliserStationsHydro, normaliserStationsNappe } from '../../lib/eau-stations.js';

export const MAINTENANT = new Date('2026-12-05T10:00:00Z');

export const OPEN_METEO = {
  latitude: 47.8, longitude: 1.8, timezone: 'Europe/Paris',
  current: { time: '2026-12-05T11:00', temperature_2m: 6.4, weather_code: 3, wind_speed_10m: 14.2 },
  daily: {
    time: ['2026-12-05', '2026-12-06', '2026-12-07'],
    weather_code: [3, 61, null],
    temperature_2m_max: [8.1, 9.3, null],
    temperature_2m_min: [2.0, 4.4, null],
    precipitation_sum: [0, 5.2, null],
    sunrise: ['2026-12-05T08:31', '2026-12-06T08:32', null],
    sunset: ['2026-12-05T16:58', '2026-12-06T16:58', null],
  },
};

// Flux DPVigilance : département fictif « 99 », orange orages et jaune crues.
export const VIGILANCE = {
  product: {
    periods: [
      {
        echeance: 'J', begin_validity_time: '2026-12-04T23:00:00Z', end_validity_time: '2026-12-05T23:00:00Z',
        timelaps: {
          domain_ids: [
            { domain_id: '99', max_color_id: 3, phenomenon_items: [
              { phenomenon_id: '3', phenomenon_max_color_id: 3 },
              { phenomenon_id: '4', phenomenon_max_color_id: 2 },
              { phenomenon_id: '1', phenomenon_max_color_id: 1 },
            ] },
            { domain_id: '98', max_color_id: 1, phenomenon_items: [{ phenomenon_id: '1', phenomenon_max_color_id: 1 }] },
          ],
        },
      },
      { echeance: 'J1', begin_validity_time: '2026-12-05T23:00:00Z', end_validity_time: '2026-12-06T23:00:00Z', timelaps: { domain_ids: [] } },
    ],
  },
};

export const GEORISQUES = {
  results: 1, page: 1,
  data: [{ code_insee: '99991', libelle_commune: 'Commune fictive', risques_detail: [
    { num_risque: '11', libelle_risque_long: 'Inondation' },
    { num_risque: '13', libelle_risque_long: 'Mouvement de terrain' },
    { num_risque: '11', libelle_risque_long: 'Inondation' },
  ] }],
};

// Hub’Eau (décision 0069), formats de la documentation : stations fictives.
export const HUBEAU_STATIONS_HYDRO = { count: 3, data: [
  { code_station: 'Z999000102', libelle_station: 'Le Ru fictif à Lointain', libelle_cours_eau: 'Ru fictif', libelle_commune: 'Lointain', latitude_station: 47.9, longitude_station: 1.9 },
  { code_station: 'Z999000101', libelle_station: 'La Rivière fictive à Proche', libelle_cours_eau: 'Rivière fictive', libelle_commune: 'Proche', latitude_station: 47.81, longitude_station: 1.81 },
  { code_station: 'mal formé', libelle_station: 'Ignorée', latitude_station: 47.8, longitude_station: 1.8 },
] };
// Hauteurs en millimètres, la plus récente d’abord.
export const HUBEAU_HAUTEURS = { count: 4, data: [
  { code_station: 'Z999000101', date_obs: '2026-12-05T09:00:00Z', resultat_obs: 1234, grandeur_hydro: 'H' },
  { code_station: 'Z999000101', date_obs: '2026-12-05T08:00:00Z', resultat_obs: 1220, grandeur_hydro: 'H' },
  { code_station: 'Z999000101', date_obs: '2026-12-05T06:00:00Z', resultat_obs: 1180, grandeur_hydro: 'H' },
  { code_station: 'Z999000101', date_obs: '2026-12-05T05:00:00Z', resultat_obs: null, grandeur_hydro: 'H' },
] };
export const HUBEAU_PIEZOMETRES = { count: 2, data: [
  { code_bss: '09999X0001/PZ1', nom_commune: 'Vieille', x: 1.81, y: 47.81, date_fin_mesure: '2019-03-01' },
  { code_bss: '09999X0002/PZ2', nom_commune: 'Nappe-Ville', x: 1.85, y: 47.85, date_fin_mesure: '2026-12-04' },
] };
export const HUBEAU_CHRONIQUES = { count: 4, data: [
  { code_bss: '09999X0002/PZ2', date_mesure: '2026-12-04', niveau_nappe_eau: 95.5 },
  { code_bss: '09999X0002/PZ2', date_mesure: '2026-12-03', niveau_nappe_eau: 95.4 },
  { code_bss: '09999X0002/PZ2', date_mesure: '2026-08-01', niveau_nappe_eau: 94 },
  { code_bss: '09999X0002/PZ2', date_mesure: '2026-02-01', niveau_nappe_eau: 96 },
] };

export const COURS_EAU = { station: normaliserStationsHydro(HUBEAU_STATIONS_HYDRO, 47.8, 1.8)[0], choisie: 'auto', ...normaliserHauteurs(HUBEAU_HAUTEURS) };
export const NAPPE = { station: normaliserStationsNappe(HUBEAU_PIEZOMETRES, 47.8, 1.8)[1], choisie: 'auto', ...normaliserNappe(HUBEAU_CHRONIQUES) };

export const VIGIEAU_UNE_ZONE = [{ id: 'z1', nom: 'Zone fictive', type: 'SUP', niveauGravite: 'alerte_renforcee' }];

// Sources injectables : par commune (code INSEE), un comportement.
export function sourcesFictives(par = {}) {
  const pour = (nom, c, defaut) => {
    const x = par[c.code_insee]?.[nom] ?? defaut;
    if (x instanceof Error) throw x;
    return typeof x === 'function' ? x() : x;
  };
  const appels = [];
  return {
    alertesVigilance: true,
    appels,
    meteo: async (c) => { appels.push(['meteo', c.code_insee]); return pour('meteo', c, normaliserMeteo(OPEN_METEO, MAINTENANT)); },
    vigilance: async (c) => { appels.push(['vigilance', c.code_insee]); return pour('vigilance', c, normaliserVigilance(VIGILANCE, '99', MAINTENANT)); },
    risques: async (c) => { appels.push(['risques', c.code_insee]); return pour('risques', c, normaliserRisques(GEORISQUES)); },
    eau: async (c) => { appels.push(['eau', c.code_insee]); return pour('eau', c, normaliserEau(200, VIGIEAU_UNE_ZONE)); },
    cours_eau: async (c) => { appels.push(['cours_eau', c.code_insee, c.station_hydro ?? null]); return pour('cours_eau', c, COURS_EAU); },
    nappe: async (c) => { appels.push(['nappe', c.code_insee, c.station_nappe ?? null]); return pour('nappe', c, NAPPE); },
    stationsEau: async (c) => pour('stationsEau', c, {
      hydro: normaliserStationsHydro(HUBEAU_STATIONS_HYDRO, 47.8, 1.8), nappe: normaliserStationsNappe(HUBEAU_PIEZOMETRES, 47.8, 1.8).slice(1),
      auto: { hydro: 'Z999000101', nappe: '09999X0002/PZ2' },
    }),
    prevision: async (c) => { appels.push(['prevision', c.code_insee]); return pour('prevision', c, { donnees: PREVISION_MAT, lu_le: MAINTENANT.toISOString(), stale: false }); },
    vigilanceMat: async (c) => pour('vigilanceMat', c, vigilanceMat(VIGILANCE, '99', MAINTENANT)),
    air: async (c) => pour('air', c, normaliserAir(AIR)),
    departement: async () => 'Département fictif',
  };
}

// Prévision détaillée (paramètres de MAT) : veille, aujourd’hui, demain.
export const PREVISION_MAT = {
  latitude: 47.8, longitude: 1.8, timezone: 'Europe/Paris',
  current: { time: '2026-12-05T11:00', temperature_2m: 6.4, apparent_temperature: 3.9, weather_code: 3, wind_speed_10m: 14.2, wind_direction_10m: 220, relative_humidity_2m: 81, pressure_msl: 1012.4 },
  hourly: {
    time: ['2026-12-05T10:00', '2026-12-05T11:00', '2026-12-05T12:00', '2026-12-05T13:00'],
    temperature_2m: [5.9, 6.4, 7.1, 7.6], precipitation_probability: [10, 10, 20, 40], weather_code: [3, 3, 3, 61],
    precipitation: [0, 0, 0, 0.4], wind_speed_10m: [12, 14, 15, 16], wind_direction_10m: [220, 220, 230, 230],
    relative_humidity_2m: [83, 81, 79, 78], wind_gusts_10m: [30, 32, 34, 36], surface_pressure: [1001, 1001, 1000, 1000],
  },
  daily: {
    time: ['2026-12-04', '2026-12-05', '2026-12-06'],
    weather_code: [2, 3, 61], temperature_2m_max: [9, 8.1, 9.3], temperature_2m_min: [1, 2.0, 4.4],
    precipitation_sum: [0, 0, 5.2], uv_index_max: [1, 1.2, null],
    sunrise: ['2026-12-04T08:30', '2026-12-05T08:31', '2026-12-06T08:32'], sunset: ['2026-12-04T16:58', '2026-12-05T16:58', '2026-12-06T16:58'],
    wind_direction_10m_dominant: [200, 220, 240], wind_gusts_10m_max: [40, 45, null],
  },
};

export const AIR = { current: { european_aqi: 32, european_aqi_ozone: 32, european_aqi_pm2_5: 12, grass_pollen: 0.4, birch_pollen: null } };

// Hors ligne : toutes les sources en panne (affichage « indisponible »).
export const sourcesEnvHorsLigne = {
  meteo: async () => { throw new Error('hors ligne'); },
  vigilance: async () => { throw new NonConfiguree('hors ligne'); },
  risques: async () => { throw new Error('hors ligne'); },
  eau: async () => { throw new Error('hors ligne'); },
  cours_eau: async () => { throw new Error('hors ligne'); },
  nappe: async () => { throw new Error('hors ligne'); },
  stationsEau: async () => { throw new Error('hors ligne'); },
  prevision: async () => { throw new Error('hors ligne'); },
  vigilanceMat: async () => { throw new NonConfiguree('hors ligne'); },
  air: async () => { throw new Error('hors ligne'); },
  departement: async () => { throw new Error('hors ligne'); },
};
