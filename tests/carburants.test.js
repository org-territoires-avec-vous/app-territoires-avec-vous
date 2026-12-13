// Carburants (T29, décision 0058) : lecture du flux (sans enseigne, chaque
// carburant avec SA date), position arrondie, et ce qu’une station affiche
// (relevé le plus récent, âge en jours de calendrier de Paris).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateUtc, lireStation, lireDepartement, positionArrondie, FluxIndisponible, lireEnseignes, lireEnseignesDepartement, requeteEnseignes } from '../lib/carburants.js';
import { affichage, ageJours, fraicheur, libelleAge, nomStation, ordonner, releveFr } from '../public/carburants.js';
import { flux } from './fixtures/carburants-flux.js';
import { overpass } from './fixtures/overpass-enseignes.js';

const T0 = Date.parse('2026-12-12T10:00:00Z');
const quand = (min) => (min === null ? null : new Date(T0 + min * 60_000).toISOString());
const reponse = (corps, status = 200) => async () => ({ ok: status < 400, status, json: async () => corps });

test('le flux ne porte aucune enseigne : la station garde la forme de la source', () => {
  for (const r of flux(quand)) {
    for (const k of Object.keys(r)) assert.doesNotMatch(k, /enseigne|ensigne|marque|brand|nom/i, `champ inventé : ${k}`);
  }
  const s = lireStation(flux(quand)[0]);
  assert.deepEqual(Object.keys(s).sort(), ['adresse', 'cp', 'departement', 'id', 'latitude', 'longitude', 'prix', 'ville']);
  assert.equal(s.id, '99100001');
  assert.equal(s.latitude, 47.81);
  assert.equal(s.longitude, 1.71);
});

test('chaque carburant garde SA date ; un prix sans date est écarté', () => {
  const [, deux, trois, , , , sansDate] = flux(quand);
  assert.deepEqual(lireStation(trois).prix, [
    { carburant: 'gazole', prix: 1.699, maj: quand(-3 * 24 * 60) },
    { carburant: 'e10', prix: 1.729, maj: quand(-30) },
  ]);
  assert.equal(lireStation(deux).prix.length, 2);
  assert.deepEqual(lireStation(sansDate).prix, [], 'un gazole sans date n’est pas gardé');
});

test('coordonnées : geom en degrés, sinon latitude × 100 000 ; aucune ⇒ nulles', () => {
  const r = flux(quand)[0];
  assert.deepEqual([lireStation({ ...r, geom: null }).latitude, lireStation({ ...r, geom: null }).longitude], [47.81, 1.71]);
  const sans = lireStation(flux(quand)[3]);
  assert.equal(sans.latitude, null);
  assert.equal(sans.longitude, null);
});

test('enregistrement illisible : null', () => {
  assert.equal(lireStation(flux(quand)[5]), null, 'identifiant non numérique');
  assert.equal(lireStation(null), null);
  assert.equal(lireStation({ id: 99100001, cp: '99100' }), null, 'sans département');
});

test('dates : avec fuseau, telles quelles ; sans fuseau, heure de Paris (hiver et été)', () => {
  assert.equal(dateUtc('2026-12-12T07:14:00+00:00'), '2026-12-12T07:14:00.000Z');
  assert.equal(dateUtc('2026-12-12T08:14:00'), '2026-12-12T07:14:00.000Z', 'hiver : UTC+1');
  assert.equal(dateUtc('2026-07-12 08:14:00'), '2026-07-12T06:14:00.000Z', 'été : UTC+2');
  assert.equal(dateUtc('hier'), null);
  assert.equal(dateUtc(null), null);
});

test('un département en panne ou mal formé est une panne, jamais « 0 station »', async () => {
  await assert.rejects(lireDepartement('99', reponse({}, 503)), FluxIndisponible);
  await assert.rejects(lireDepartement('99', reponse({ results: [] })), FluxIndisponible);
  await assert.rejects(lireDepartement('99', reponse([])), /aucune station/);
  await assert.rejects(lireDepartement('99', async () => { throw new Error('délai dépassé'); }), /délai dépassé/);
  const lues = await lireDepartement('99', reponse(flux(quand)));
  assert.deepEqual(lues.map((s) => s.id), ['99100001', '99100002', '99100003', '99100004', '99100005', '99100007'], 'département 98 et id illisible écartés');
});

test('la requête vise le seul département, sans enseigne à chercher', async () => {
  let vue;
  await lireDepartement('2A', async (u) => { vue = u; return { ok: true, json: async () => [{ ...flux(quand)[0], code_departement: '2A' }] }; });
  assert.match(decodeURIComponent(vue), /code_departement="2A"/);
});

// ── Enseignes (OpenStreetMap, par l’identifiant officiel) ─────────
test('enseignes : par l’identifiant officiel, la marque seule ; deux marques ⇒ aucune', () => {
  assert.deepEqual(lireEnseignes(overpass().elements).sort((a, b) => a.id.localeCompare(b.id)), [
    { id: '99100001', enseigne: 'E.Leclerc' },
    { id: '99100002', enseigne: 'TotalEnergies' },
    { id: '99100005', enseigne: 'Intermarché' },
    { id: '99100007', enseigne: 'Intermarché' },
  ]);
  // Un objet sans marque à côté d’un objet avec : ambigu, aucune.
  assert.deepEqual(lireEnseignes([{ tags: { brand: 'Esso', 'ref:FR:prix-carburants': '12345678' } }, { tags: { 'ref:FR:prix-carburants': '12345678' } }]), []);
  assert.deepEqual(lireEnseignes([null, { tags: null }, { tags: { brand: 'x'.repeat(81), 'ref:FR:prix-carburants': '12345678' } }]), []);
});

test('enseignes : requête d’un département de niveau 6 (pas la région du même numéro), outre-mer compris', async () => {
  assert.match(requeteEnseignes('24'), /"ref:INSEE"="24"\]\["admin_level"~"\^6\$"\]/);
  assert.match(requeteEnseignes('974'), /"admin_level"~"\^\(4\|6\)\$"/);
  let vu;
  const ok = await lireEnseignesDepartement('45', async (u, o) => { vu = { u, o }; return { ok: true, json: async () => overpass() }; });
  assert.equal(ok.length, 4);
  assert.equal(vu.o.method, 'POST');
  assert.match(new URLSearchParams(vu.o.body).get('data'), /"ref:INSEE"="45"/);
});

test('enseignes : toute réponse qui n’en est pas une est une panne, jamais « aucune enseigne »', async () => {
  await assert.rejects(lireEnseignesDepartement('99', reponse({}, 429)), (e) => e instanceof FluxIndisponible && /HTTP 429/.test(e.message));
  await assert.rejects(lireEnseignesDepartement('99', reponse([])), /mal formée/);
  await assert.rejects(lireEnseignesDepartement('99', reponse({ elements: [] })), /aucune station repérée/);
  await assert.rejects(lireEnseignesDepartement('99', reponse({ elements: [], remark: 'runtime error: Query timed out' })), /timed out/);
  await assert.rejects(lireEnseignesDepartement('99', async () => { throw new Error('délai dépassé'); }), /délai dépassé/);
});

test('nom affiché : celui de l’intercommunalité, sinon l’enseigne, sinon la source', () => {
  const s = { adresse: '1 route fictive', ville: 'VILLE', nom: null, enseigne: null };
  assert.equal(nomStation(s), 'Station — 1 route fictive, VILLE');
  assert.equal(nomStation({ ...s, enseigne: 'E.Leclerc' }), 'E.Leclerc — VILLE');
  assert.equal(nomStation({ ...s, enseigne: 'E.Leclerc', nom: 'Leclerc du rond-point' }), 'Leclerc du rond-point');
});

test('« Autour de moi » : position arrondie à deux décimales ; invalide ⇒ null', () => {
  assert.deepEqual(positionArrondie(47.876543, 1.712345), { latitude: 47.88, longitude: 1.71 });
  assert.equal(positionArrondie(undefined, 1), null);
  assert.equal(positionArrondie('abc', 1), null);
  assert.equal(positionArrondie(91, 1), null);
});

// ── Affichage (public/carburants.js) ───────────────────────────
const maintenant = new Date('2026-12-12T08:00:00Z'); // 9 h à Paris

test('âge en jours de calendrier : un relevé d’hier 23 h 30 est « d’hier »', () => {
  assert.equal(ageJours('2026-12-11T22:30:00Z', maintenant), 1);
  assert.equal(libelleAge(1), 'Relevé d’hier');
  assert.equal(ageJours('2026-12-11T23:30:00Z', maintenant), 0, '0 h 30 à Paris : du jour');
  assert.equal(libelleAge(0), 'Relevé du jour');
  assert.equal(libelleAge(3), 'Relevé il y a 3 jours');
  assert.equal(ageJours('2026-12-13T08:00:00Z', maintenant), 0, 'horloge en avance : jamais négatif');
});

test('changement d’heure : dates de Paris, pas des durées', () => {
  // Nuit du 25 octobre 2026 (passage à l’heure d’hiver, 25 h) : relevé le 24 à 23 h 30, lu le 25 à 23 h.
  assert.equal(ageJours('2026-10-24T21:30:00Z', new Date('2026-10-25T22:00:00Z')), 1);
  // 29 mars 2026 (journée de 23 h) : relevé le 28 à 0 h 30, lu le 29 à 23 h 30 — 46 h, mais « d’hier ».
  assert.equal(ageJours('2026-03-27T23:30:00Z', new Date('2026-03-29T21:30:00Z')), 1);
  assert.equal(releveFr('2026-07-12T06:14:00Z'), '12/07 à 8 h 14');
  assert.equal(releveFr('2026-12-12T07:05:00Z'), '12/12 à 8 h 05');
});

const station = (id, distance, prix) => ({ id, nom: null, adresse: 'a', ville: 'v', distance_km: distance, prix });

test('deux dates dans une station : seul le relevé le plus récent s’affiche, l’autre est écarté et nommé', () => {
  const s = station('1', 2, [{ carburant: 'gazole', prix: 1.7, maj: '2026-12-08T07:00:00Z' }, { carburant: 'e10', prix: 1.75, maj: '2026-12-12T07:00:00Z' }]);
  assert.deepEqual(affichage(s, 'gazole'), { etat: 'ecarte', maj: '2026-12-08T07:00:00Z' });
  assert.equal(affichage(s, 'e10').etat, 'ok');
  assert.equal(affichage(s, 'sp98').etat, 'absent');
  // Même jour, heures différentes : les deux restent.
  const t = station('2', 2, [{ carburant: 'gazole', prix: 1.7, maj: '2026-12-12T05:00:00Z' }, { carburant: 'e10', prix: 1.75, maj: '2026-12-12T07:00:00Z' }]);
  assert.equal(affichage(t, 'gazole').etat, 'ok');
});

test('tri par prix ou par distance ; une station sans distance est rangée à part', () => {
  const g = (p) => [{ carburant: 'gazole', prix: p, maj: '2026-12-12T07:00:00Z' }];
  const l = [station('proche', 1, g(1.8)), station('loin', 9, g(1.6)), station('moyen', 5, g(1.7)), station('sans', null, g(1.5)),
    station('e10', 2, [{ carburant: 'e10', prix: 1.7, maj: '2026-12-12T07:00:00Z' }])];
  const p = ordonner(l, 'gazole', 'prix');
  assert.deepEqual(p.classees.map((v) => v.station.id), ['loin', 'moyen', 'proche']);
  assert.deepEqual(p.sansPosition.map((v) => v.station.id), ['sans']);
  assert.equal(p.absentes, 1);
  assert.deepEqual(ordonner(l, 'gazole', 'distance').classees.map((v) => v.station.id), ['proche', 'moyen', 'loin']);
});

test('comme MAT : un relevé ancien ne passe jamais devant un relevé du jour, et se grise', () => {
  const maintenant = new Date('2026-12-13T10:00:00Z');
  const g = (p, maj) => [{ carburant: 'gazole', prix: p, maj }];
  const l = [station('vieux', 1, g(1.5, '2026-12-08T07:00:00Z')), station('hier', 2, g(1.6, '2026-12-12T07:00:00Z')),
    station('jour-cher', 9, g(1.9, '2026-12-13T07:00:00Z')), station('jour', 5, g(1.8, '2026-12-13T08:00:00Z')),
    station('sans-vieux', null, g(1.4, '2026-12-01T07:00:00Z')), station('sans-jour', null, g(1.7, '2026-12-13T07:00:00Z'))];
  const p = ordonner(l, 'gazole', 'prix', maintenant);
  assert.deepEqual(p.classees.map((v) => v.station.id), ['jour', 'jour-cher', 'hier', 'vieux']);
  assert.deepEqual(p.sansPosition.map((v) => v.station.id), ['sans-jour', 'sans-vieux']);
  assert.deepEqual(ordonner(l, 'gazole', 'distance', maintenant).classees.map((v) => v.station.id), ['jour', 'jour-cher', 'hier', 'vieux']);
  assert.deepEqual(p.classees.map((v) => fraicheur(v.age)), ['', '', 'tiede', 'froid']);
  assert.equal(fraicheur(2), 'tiede');
});
