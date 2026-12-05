// « Ouverte » / « fermée » à l’heure de Paris (T16, BF-07) : aux bascules
// été/hiver, aux changements d’heure, en fermeture exceptionnelle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etatSite, heureDeParis, lireFermetures, lireSite, ordonner, saison } from '../lib/dechetteries.js';

const SITE = {
  nom: 'Déchetterie fictive', actif: true, bascule_ete: '04-01', bascule_hiver: '10-01',
  // Été : mardi et samedi 9 h – 12 h et 14 h – 18 h 30 ; hiver : mardi et samedi 9 h – 12 h et 14 h – 17 h.
  horaires_ete: [2, 6].flatMap((jour) => [{ jour, ouverture: '09:00', fermeture: '12:00' }, { jour, ouverture: '14:00', fermeture: '18:30' }]),
  horaires_hiver: [2, 6].flatMap((jour) => [{ jour, ouverture: '09:00', fermeture: '12:00' }, { jour, ouverture: '14:00', fermeture: '17:00' }]),
};
const a = (iso, fermetures = []) => etatSite(SITE, fermetures, new Date(iso));

test('heure de Paris, pas celle du serveur (UTC+1 l’hiver, UTC+2 l’été)', () => {
  assert.deepEqual(heureDeParis(new Date('2026-12-05T23:30:00Z')), { date: '2026-12-06', moisJour: '12-06', jour: 7, heure: '00:30' });
  assert.equal(heureDeParis(new Date('2026-07-04T16:15:00Z')).heure, '18:15');
});

test('bascule été/hiver : le 31 mars est l’hiver, le 1ᵉʳ avril l’été ; le 30 septembre l’été, le 1ᵉʳ octobre l’hiver', () => {
  assert.equal(saison(SITE, '03-31'), 'hiver');
  assert.equal(saison(SITE, '04-01'), 'ete');
  assert.equal(saison(SITE, '09-30'), 'ete');
  assert.equal(saison(SITE, '10-01'), 'hiver');
  // Bascules « à l’envers » (hiver avant été dans l’année) : l’année se découpe autrement.
  const inverse = { bascule_ete: '11-01', bascule_hiver: '03-01' };
  assert.equal(saison(inverse, '12-15'), 'ete');
  assert.equal(saison(inverse, '06-15'), 'hiver');
});

test('17 h 30 un samedi : fermée l’hiver, ouverte l’été (même heure, saisons différentes)', () => {
  // Samedi 28 mars 2026, 17 h 30 à Paris (UTC+1, avant le changement d’heure du 29).
  const hiver = a('2026-03-28T16:30:00Z');
  assert.equal(hiver.saison, 'hiver');
  assert.equal(hiver.ouverte, false);
  // Samedi 4 avril 2026, 17 h 30 à Paris (UTC+2).
  const ete = a('2026-04-04T15:30:00Z');
  assert.equal(ete.saison, 'ete');
  assert.equal(ete.ouverte, true);
});

test('bornes des plages : ouverte à l’heure d’ouverture, fermée à l’heure de fermeture', () => {
  // Mardi 8 décembre 2026 (UTC+1).
  assert.equal(a('2026-12-08T07:59:00Z').ouverte, false); // 8 h 59
  assert.equal(a('2026-12-08T08:00:00Z').ouverte, true); // 9 h
  assert.equal(a('2026-12-08T10:59:00Z').ouverte, true); // 11 h 59
  assert.equal(a('2026-12-08T11:00:00Z').ouverte, false); // 12 h (pause)
  assert.equal(a('2026-12-08T13:00:00Z').ouverte, true); // 14 h
  assert.equal(a('2026-12-08T16:00:00Z').ouverte, false); // 17 h
  assert.equal(a('2026-12-09T09:00:00Z').ouverte, false, 'mercredi : fermée');
  assert.deepEqual(a('2026-12-08T07:00:00Z').aujourdhui, [{ ouverture: '09:00', fermeture: '12:00' }, { ouverture: '14:00', fermeture: '17:00' }]);
});

test('changement d’heure : dimanche 29 mars et 25 octobre 2026, le calcul suit l’heure légale', () => {
  // Samedi 24 octobre 2026, 18 h à Paris = 16 h UTC (encore l’heure d’été, mais saison « hiver » depuis le 1ᵉʳ octobre).
  assert.equal(a('2026-10-24T16:00:00Z').ouverte, false);
  // Mardi 31 mars 2026, 9 h 30 à Paris = 7 h 30 UTC (heure d’été depuis le 29) : saison hiver, ouverte.
  const r = a('2026-03-31T07:30:00Z');
  assert.equal(r.saison, 'hiver');
  assert.equal(r.ouverte, true);
});

test('fermeture exceptionnelle : fermée pendant une plage normalement ouverte, motif affiché', () => {
  const f = [{ du: '2026-12-08', au: '2026-12-08', motif: 'Inventaire' }];
  const r = a('2026-12-08T09:00:00Z', f);
  assert.equal(r.ouverte, false);
  assert.deepEqual(r.fermeture, { du: '2026-12-08', au: '2026-12-08', motif: 'Inventaire' });
  assert.deepEqual(r.aujourdhui, []);
  // Le lendemain de la fermeture (jour fermé de toute façon) puis le samedi suivant : rouverte.
  assert.equal(a('2026-12-12T09:00:00Z', f).ouverte, true);
  // Fermeture qui finit à minuit, heure de Paris : 23 h 30 UTC le 8 = 0 h 30 le 9 à Paris.
  assert.equal(a('2026-12-08T23:30:00Z', f).fermeture, undefined);
});

test('site désactivé : jamais « ouverte »', () => {
  assert.equal(etatSite({ ...SITE, actif: false }, [], new Date('2026-12-08T09:00:00Z')).ouverte, false);
});

test('le plus proche de la mairie d’abord ; sans coordonnées de mairie, aucune distance inventée', () => {
  const sites = [{ nom: 'Loin', latitude: 47.9, longitude: 2.2 }, { nom: 'Proche', latitude: 47.81, longitude: 1.79 }];
  const o = ordonner(sites, { latitude: 47.8, longitude: 1.8 });
  assert.deepEqual(o.map((s) => s.nom), ['Proche', 'Loin']);
  assert.ok(o[0].distance_km < 2);
  const sans = ordonner(sites, { latitude: null, longitude: null });
  assert.deepEqual(sans.map((s) => [s.nom, s.distance_km]), [['Loin', null], ['Proche', null]]);
});

test('validation des saisies de la comcom', () => {
  const ok = { nom: 'Site', adresse: 'Rue', latitude: 47.8, longitude: 1.8, horaires_ete: SITE.horaires_ete, horaires_hiver: [], bascule_ete: '04-01', bascule_hiver: '10-01' };
  assert.ok(lireSite(ok).site);
  assert.match(lireSite({ ...ok, bascule_ete: '13-01' }).erreur, /bascules/);
  assert.match(lireSite({ ...ok, horaires_ete: [{ jour: 8, ouverture: '09:00', fermeture: '12:00' }] }).erreur, /horaires/);
  assert.match(lireSite({ ...ok, horaires_ete: [{ jour: 1, ouverture: '12:00', fermeture: '09:00' }] }).erreur, /horaires/);
  assert.match(lireSite({ ...ok, latitude: 'x' }).erreur, /coordonnées/);
  assert.ok(lireFermetures([{ du: '2026-12-24', au: '2026-12-26', motif: 'Fêtes' }]).fermetures);
  assert.ok(lireFermetures([{ du: '2026-12-26', au: '2026-12-24', motif: 'Fêtes' }]).erreur);
  assert.ok(lireFermetures([{ du: '2026-12-24', au: '2026-12-24', motif: '' }]).erreur);
});
