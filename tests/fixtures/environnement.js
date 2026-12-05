// Réponses des sources de T15 (formats réels, données fictives) et sources
// injectables : aucun appel réseau en test (la CI n’est pas un habitant).
import { normaliserEau, normaliserMeteo, normaliserRisques, normaliserVigilance, NonConfiguree } from '../../lib/environnement.js';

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
    appels,
    meteo: async (c) => { appels.push(['meteo', c.code_insee]); return pour('meteo', c, normaliserMeteo(OPEN_METEO)); },
    vigilance: async (c) => { appels.push(['vigilance', c.code_insee]); return pour('vigilance', c, normaliserVigilance(VIGILANCE, '99', MAINTENANT)); },
    risques: async (c) => { appels.push(['risques', c.code_insee]); return pour('risques', c, normaliserRisques(GEORISQUES)); },
    eau: async (c) => { appels.push(['eau', c.code_insee]); return pour('eau', c, normaliserEau(200, VIGIEAU_UNE_ZONE)); },
  };
}

// Hors ligne : toutes les sources en panne (affichage « indisponible »).
export const sourcesEnvHorsLigne = {
  meteo: async () => { throw new Error('hors ligne'); },
  vigilance: async () => { throw new NonConfiguree('hors ligne'); },
  risques: async () => { throw new Error('hors ligne'); },
  eau: async () => { throw new Error('hors ligne'); },
};
