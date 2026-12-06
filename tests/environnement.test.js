// Sources de T15 sans réseau : formats réels (fixtures), état de chaque source,
// cache par commune, et jamais de valeur par défaut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  creerEnvironnement, creerSourcesEnvironnement, normaliserEau, normaliserMeteo, normaliserRisques, normaliserVigilance,
} from '../lib/environnement.js';
import { GEORISQUES, MAINTENANT, OPEN_METEO, VIGILANCE, VIGIEAU_UNE_ZONE, sourcesFictives } from './fixtures/environnement.js';

const C = { id: 'c1', code_insee: '99991', departement: '99', latitude: 47.8, longitude: 1.8 };

test('météo : une mesure absente reste null, jamais 0', () => {
  const m = normaliserMeteo(OPEN_METEO, MAINTENANT);
  assert.equal(m.actuel.temperature, 6.4);
  assert.deepEqual(m.jours[2], { date: '2026-12-07', code: null, min: null, max: null, pluie: null, lever: null, coucher: null });
  assert.equal(m.jours[0].lever, '08:31');
  assert.equal(m.jours[0].coucher, '16:58');
  assert.equal(m.jours[0].pluie, 0, 'un 0 mesuré reste 0');
  assert.throws(() => normaliserMeteo({}), /mal formée/);
});

test('vigilance : période en cours, département, phénomènes ≥ jaune ; crues à part', () => {
  const v = normaliserVigilance(VIGILANCE, '99', MAINTENANT);
  assert.equal(v.vigilance.niveau, 3);
  assert.equal(v.vigilance.couleur, 'orange');
  assert.deepEqual(v.vigilance.phenomenes, [{ phenomene: 'orages', niveau: 3, couleur: 'orange' }]);
  assert.deepEqual(v.crues, { niveau: 2, couleur: 'jaune' });
  const vert = normaliserVigilance(VIGILANCE, '98', MAINTENANT);
  assert.equal(vert.vigilance.couleur, 'vert');
  assert.equal(vert.crues, null, 'crues absentes du flux : inconnues, pas « vert »');
  assert.throws(() => normaliserVigilance(VIGILANCE, '97', MAINTENANT), /absent du flux/);
  assert.throws(() => normaliserVigilance(VIGILANCE, '99', new Date('2027-01-01T00:00:00Z')), /aucune période/);
});

test('risques : libellés dédoublonnés et triés', () => {
  assert.deepEqual(normaliserRisques(GEORISQUES).risques, ['Inondation', 'Mouvement de terrain']);
  assert.throws(() => normaliserRisques({ erreur: 1 }), /mal formée/);
});

test('eau : niveau au point, 409 ⇒ plusieurs zones et renvoi vers vigieau.gouv.fr', () => {
  assert.deepEqual(normaliserEau(200, VIGIEAU_UNE_ZONE), { niveau: 3, libelle: 'alerte renforcée', plusieurs_zones: false, lien: 'https://vigieau.gouv.fr' });
  assert.equal(normaliserEau(200, []).libelle, 'aucune restriction');
  const multi = normaliserEau(409, null);
  assert.equal(multi.niveau, null);
  assert.equal(multi.plusieurs_zones, true);
  assert.equal(normaliserEau(200, [...VIGIEAU_UNE_ZONE, { id: 'z2', niveauGravite: 'vigilance' }]).plusieurs_zones, true);
  assert.throws(() => normaliserEau(500, null), /HTTP 500/);
  assert.throws(() => normaliserEau(200, { autre: 1 }), /mal formée/);
});

test('sources réelles : adresses construites par code INSEE et au point de la mairie, vigilance non configurée', async () => {
  const urls = [];
  const f = async (u) => {
    urls.push(u);
    const corps = u.includes('open-meteo') ? OPEN_METEO : u.includes('georisques') ? GEORISQUES : VIGIEAU_UNE_ZONE;
    return { ok: true, status: 200, json: async () => corps };
  };
  const s = creerSourcesEnvironnement({ fetch: f, env: {} });
  await s.meteo(C);
  await s.risques(C);
  await s.eau(C);
  assert.match(urls[0], /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=47\.8&longitude=1\.8/);
  assert.equal(urls[1], 'https://georisques.gouv.fr/api/v1/gaspar/risques?code_insee=99991');
  assert.match(urls[2], /^https:\/\/api\.vigieau\.gouv\.fr\/api\/zones\?lon=1\.8&lat=47\.8&commune=99991&profil=particulier$/);
  await assert.rejects(s.vigilance(C), /METEOFRANCE_VIGILANCE_URL/);
  await assert.rejects(s.eau({ ...C, latitude: null }), /coordonnées/);
  // Clé Météo-France en en-tête, jamais dans l’adresse.
  let entetes;
  const sv = creerSourcesEnvironnement({ fetch: async (u, o) => { entetes = o.headers; return { ok: true, json: async () => VIGILANCE }; }, env: { METEOFRANCE_VIGILANCE_URL: 'https://flux.essai.invalid/vigilance', METEOFRANCE_API_TOKEN: 'cle-essai' } });
  await sv.vigilance(C).catch(() => {}); // résultat selon la date du jour : seul l’en-tête compte ici
  assert.equal(entetes.apikey, 'cle-essai');
});

test('cache par commune ; une source en panne ⇒ « indisponible », les autres continuent', async () => {
  let t = 0;
  const sources = sourcesFictives({ 99992: { risques: new Error('Géorisques en panne') } });
  const env = creerEnvironnement(sources, { maintenant: () => t });
  const a = await env(C);
  assert.equal(a.meteo.etat, 'ok');
  assert.equal(a.vigilance.donnees.couleur, 'orange');
  assert.deepEqual(a.crues.donnees, { niveau: 2, couleur: 'jaune' });
  const b = await env({ ...C, id: 'c2', code_insee: '99992' });
  assert.deepEqual(b.risques, { etat: 'indisponible', source: 'Géorisques' });
  assert.equal(b.meteo.etat, 'ok');
  const n = sources.appels.length;
  await env(C);
  assert.equal(sources.appels.length, n, 'deuxième lecture servie par le cache');
  t += 31 * 60_000;
  await env(C);
  assert.ok(sources.appels.some(([s], i) => i >= n && s === 'meteo'), 'météo relue après 30 min');
});
