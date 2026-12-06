// Réponse MET Norway (format réel « complete », données fictives).
const pas = (iso, temp, symbole, pluie, six = false) => ({
  time: iso,
  data: {
    instant: { details: { air_temperature: temp, apparent_air_temperature: temp - 3, wind_speed: 5, wind_from_direction: 225, relative_humidity: 80, air_pressure_at_sea_level: 1012 } },
    ...(six ? {} : { next_1_hours: { summary: { symbol_code: symbole }, details: { precipitation_amount: pluie } } }),
    next_6_hours: { summary: { symbol_code: symbole }, details: { air_temperature_max: temp + 1, air_temperature_min: temp - 1, precipitation_amount: pluie * 6 } },
  },
});
export const MET = { properties: { timeseries: [
  pas('2026-12-07T09:00:00Z', 4, 'partlycloudy_day', 0),
  pas('2026-12-07T10:00:00Z', 6, 'lightrain', 0.4),
  pas('2026-12-07T11:00:00Z', 7, 'heavyrainandthunder', 2),
  pas('2026-12-08T11:00:00Z', 9, 'cloudy', 0, true),
  pas('2026-12-08T17:00:00Z', 8, 'cloudy', 0, true),
  pas('2026-12-09T00:00:00Z', 2, 'clearsky_night', 0, true),
] } };

