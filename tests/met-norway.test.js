// Repli MET Norway (décision 0043) : conversion au format d’Open-Meteo, rien
// d’inventé (rafales, risque de pluie, UV nuls), lever et coucher calculés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeOmm, heureParis, metNorwayVersOpenMeteo, soleil } from '../lib/met-norway.js';
import { creerSourcesEnvironnement } from '../lib/environnement.js';

import { MET } from './fixtures/met-norway.js';

test('pictogrammes MET Norway → codes OMM ; heure de Paris', () => {
  assert.equal(codeOmm('clearsky_day'), 0);
  assert.equal(codeOmm('lightrainshowers_night'), 80);
  assert.equal(codeOmm('heavyrainandthunder'), 95);
  assert.equal(codeOmm('inconnu'), null);
  assert.equal(heureParis('2026-12-07T09:00:00Z'), '2026-12-07T10:00');
  assert.equal(heureParis('2026-07-07T09:00:00Z'), '2026-07-07T11:00');
});

test('lever et coucher calculés (Meung-sur-Loire, 7 décembre) à quelques minutes près', () => {
  const s = soleil('2026-12-07', 47.83, 1.70);
  const min = (h) => +h.slice(11, 13) * 60 + +h.slice(14, 16);
  assert.ok(Math.abs(min(s.lever) - (8 * 60 + 28)) <= 5, s.lever);
  assert.ok(Math.abs(min(s.coucher) - (17 * 60 + 1)) <= 5, s.coucher);
});

test('conversion : maintenant, heures, jours ; jamais de valeur inventée', () => {
  const d = metNorwayVersOpenMeteo(MET, '47.8', '1.7');
  assert.equal(d.source, 'MET Norway');
  assert.equal(d.current.time, '2026-12-07T10:00');
  assert.equal(d.current.temperature_2m, 4);
  assert.equal(d.current.wind_speed_10m, 18);
  assert.equal(d.current.wind_gusts_10m, null);
  assert.deepEqual(d.hourly.time, ['2026-12-07T10:00', '2026-12-07T11:00', '2026-12-07T12:00']);
  assert.deepEqual(d.hourly.precipitation_probability, [null, null, null]);
  assert.deepEqual(d.daily.time, ['2026-12-07', '2026-12-08'], 'le 9 (minuit seul) est écarté');
  assert.equal(d.daily.weather_code[0], 95);
  assert.equal(d.daily.temperature_2m_max[1], 10);
  assert.equal(d.daily.precipitation_sum[0], 12.4, 'dernière échéance horaire : cumul des 6 h suivantes');
  assert.deepEqual(d.daily.uv_index_max, [null, null]);
  assert.throws(() => metNorwayVersOpenMeteo({}, 1, 2));
});

test('Open-Meteo en 429 ⇒ repli MET Norway, identifié par son User-Agent', async () => {
  const appels = [];
  const f = async (url, o) => {
    appels.push([String(url), o?.headers?.['user-agent'] ?? null]);
    if (String(url).includes('open-meteo')) return new Response('quota', { status: 429 });
    return new Response(JSON.stringify(MET), { status: 200 });
  };
  const s = creerSourcesEnvironnement({ fetch: f, env: {}, maintenant: () => Date.parse('2026-12-07T09:30:00Z') });
  const r = await s.prevision({ code_insee: '99999', latitude: 47.8, longitude: 1.7 });
  assert.equal(r.donnees.source, 'MET Norway');
  assert.match(appels[1][0], /^https:\/\/api\.met\.no\/.*lat=47\.8000&lon=1\.7000/);
  assert.match(appels[1][1], /^TerritoiresAvecVous\//);
  const m = await s.meteo({ code_insee: '99999', latitude: 47.8, longitude: 1.7 });
  assert.equal(m.actuel.temperature, 4);
});

test('clé Open-Meteo : adresse « customer-api » et clé en paramètre', async () => {
  let vu;
  const f = async (url) => { vu = String(url); return new Response(JSON.stringify({ current: {}, daily: { time: [] } }), { status: 200 }); };
  const s = creerSourcesEnvironnement({ fetch: f, env: { OPEN_METEO_API_KEY: 'cle-essai' } });
  await s.prevision({ latitude: 47.8, longitude: 1.7 });
  assert.match(vu, /^https:\/\/customer-api\.open-meteo\.com\/v1\/forecast\?.*apikey=cle-essai/);
});
