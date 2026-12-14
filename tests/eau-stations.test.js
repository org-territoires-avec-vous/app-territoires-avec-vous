// Cours d’eau et nappe de la carte « Eau » (décision 0069), sans réseau :
// choix automatique de la station la plus proche AVEC des relevés récents,
// choix de la mairie, ligne masquée, et jamais de valeur inventée.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  creerSourcesEau, distanceKm, Masquee, normaliserHauteurs, normaliserNappe, normaliserStationsHydro, normaliserStationsNappe,
} from '../lib/eau-stations.js';
import { creerCacheLecture, creerEnvironnement } from '../lib/environnement.js';
import { HUBEAU_CHRONIQUES, HUBEAU_HAUTEURS, HUBEAU_PIEZOMETRES, HUBEAU_STATIONS_HYDRO, MAINTENANT, sourcesFictives } from './fixtures/environnement.js';

const C = { id: 'c1', code_insee: '99991', departement: '99', latitude: 47.8, longitude: 1.8, station_hydro: null, station_nappe: null };

test('distance à vol d’oiseau', () => {
  assert.ok(Math.abs(distanceKm(47.8, 1.8, 47.9, 1.8) - 11.1) < 0.1);
});

test('stations hydrométriques : triées par distance, code mal formé écarté', () => {
  const s = normaliserStationsHydro(HUBEAU_STATIONS_HYDRO, 47.8, 1.8);
  assert.deepEqual(s.map((x) => x.code), ['Z999000101', 'Z999000102']);
  assert.equal(s[0].cours_eau, 'Rivière fictive');
  assert.throws(() => normaliserStationsHydro({}, 47.8, 1.8), /mal formée/);
});

test('hauteurs : millimètres → mètres, relevé d’il y a 3 h pour la tendance, null ignoré', () => {
  const h = normaliserHauteurs(HUBEAU_HAUTEURS);
  assert.equal(h.hauteur_m, 1.23);
  assert.equal(h.le, '2026-12-05T09:00:00Z');
  assert.deepEqual(h.avant, { hauteur_m: 1.18, le: '2026-12-05T06:00:00Z' });
  assert.throws(() => normaliserHauteurs({ data: [] }), /aucun relevé/);
});

test('nappe : calcul de MAT (position sur l’année), mais jamais 50 % inventé', () => {
  assert.deepEqual(normaliserNappe(HUBEAU_CHRONIQUES), { pct: 75, libelle: 'Haut', tendance: 'hausse', le: '2026-12-04' });
  assert.throws(() => normaliserNappe({ data: [{ date_mesure: '2026-12-04', niveau_nappe_eau: 3 }] }), /insuffisant/);
  const p = normaliserStationsNappe(HUBEAU_PIEZOMETRES, 47.8, 1.8);
  assert.equal(p[0].code, '09999X0001/PZ1');
});

// Hub’Eau simulé : la station la plus proche n’a PAS de relevé récent.
function hubeau({ proche = 'ancien' } = {}) {
  const urls = [];
  const lire = async (url) => {
    urls.push(url);
    const u = new URL(url);
    if (u.pathname.endsWith('/hydrometrie/referentiel/stations')) {
      const code = u.searchParams.get('code_station');
      return code ? { data: HUBEAU_STATIONS_HYDRO.data.filter((s) => s.code_station === code) } : HUBEAU_STATIONS_HYDRO;
    }
    if (u.pathname.endsWith('/hydrometrie/observations_tr')) {
      const code = u.searchParams.get('code_entite');
      if (code === 'Z999000101' && proche === 'ancien') return { data: [{ date_obs: '2026-11-01T00:00:00Z', resultat_obs: 900, grandeur_hydro: 'H' }] };
      return { data: HUBEAU_HAUTEURS.data.map((o) => ({ ...o, code_station: code })) };
    }
    if (u.pathname.endsWith('/niveaux_nappes/stations')) {
      const code = u.searchParams.get('code_bss');
      return code ? { data: HUBEAU_PIEZOMETRES.data.filter((s) => s.code_bss === code) } : HUBEAU_PIEZOMETRES;
    }
    if (u.pathname.endsWith('/niveaux_nappes/chroniques')) return HUBEAU_CHRONIQUES;
    throw new Error(`inattendu : ${url}`);
  };
  const maintenant = () => MAINTENANT.getTime();
  return { urls, sources: creerSourcesEau({ lire, env: {}, maintenant, cache: (o) => creerCacheLecture({ ...o, maintenant }) }) };
}

test('automatique : la plus proche AVEC un relevé récent (une station muette est sautée)', async () => {
  const { sources } = hubeau();
  const r = await sources.cours_eau(C);
  assert.equal(r.station.code, 'Z999000102', 'la plus proche n’a qu’un relevé d’un mois : on prend la suivante');
  assert.equal(r.choisie, 'auto');
  assert.equal(r.hauteur_m, 1.23);
  const n = await sources.nappe(C);
  assert.equal(n.station.code, '09999X0002/PZ2', 'piézomètre plus mesuré depuis 2019 écarté');
  assert.equal(n.station.commune, 'Nappe-Ville');
});

test('choix de la mairie : sa station, même si une autre est plus proche ; « aucune » masque la ligne', async () => {
  const { sources, urls } = hubeau({ proche: 'recent' });
  const r = await sources.cours_eau({ ...C, station_hydro: 'Z999000102' });
  assert.equal(r.station.code, 'Z999000102');
  assert.equal(r.choisie, 'mairie');
  assert.ok(urls.every((u) => !u.includes('distance=')), 'aucune recherche de proximité quand la mairie a choisi');
  await assert.rejects(sources.cours_eau({ ...C, station_hydro: 'aucune' }), Masquee);
  await assert.rejects(sources.nappe({ ...C, station_nappe: 'aucune' }), Masquee);
});

test('console : stations proches et choix automatique du moment', async () => {
  const { sources } = hubeau();
  const r = await sources.stationsEau(C);
  assert.deepEqual(r.hydro.map((s) => s.code), ['Z999000101', 'Z999000102']);
  assert.deepEqual(r.nappe.map((s) => s.code), ['09999X0002/PZ2'], 'seuls les piézomètres encore mesurés');
  assert.deepEqual(r.auto, { hydro: 'Z999000102', nappe: '09999X0002/PZ2' });
});

test('aucune station proche : erreur (« indisponible »), jamais une hauteur inventée', async () => {
  const maintenant = () => MAINTENANT.getTime();
  const s = creerSourcesEau({ lire: async () => ({ data: [] }), env: {}, maintenant, cache: (o) => creerCacheLecture({ ...o, maintenant }) });
  await assert.rejects(s.cours_eau(C), /aucune station/);
  await assert.rejects(s.nappe(C), /aucun piézomètre/);
});

test('environnement : « masquee » pour une ligne retirée, choix de la mairie dans la clé de cache', async () => {
  const sources = sourcesFictives({ 99991: { cours_eau: () => { throw new Masquee(); } } });
  const env = creerEnvironnement(sources);
  const r = await env(C);
  assert.deepEqual(r.cours_eau, { etat: 'masquee' });
  assert.equal(r.nappe.etat, 'ok');
  await env({ ...C, station_nappe: '09999X0002/PZ2' });
  assert.equal(sources.appels.filter(([n]) => n === 'nappe').length, 2, 'un nouveau choix se relit tout de suite');
});
