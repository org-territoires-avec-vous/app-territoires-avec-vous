// L’essentiel de l’accueil (décision 0031) : ambiance météo et festive, mairie
// ouverte ou fermée, « Aujourd’hui / Demain / Dans N jours », numéros d’urgence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ambiance, ecartJours, etatMairie, familleMeteo, fetes, heureDeParis, heureFr, libelleJours, momentDuJour, paques, pictoMeteo, URGENCES,
} from '../public/essentiel.js';

const p = (date, hhmm, jour) => {
  const [a, m, d] = date.split('-').map(Number);
  return { date, annee: a, mois: m, jourDuMois: d, jour, minutes: Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) };
};

test('heure de Paris, quel que soit le fuseau : 23 h 30 UTC le 5 décembre = 6 décembre 0 h 30 à Paris', () => {
  const h = heureDeParis(new Date('2026-12-05T23:30:00Z'));
  assert.equal(h.date, '2026-12-06');
  assert.equal(h.minutes, 30);
  assert.equal(h.jour, 7, 'dimanche');
});

test('familles météo WMO ; code absent = rien à dessiner', () => {
  assert.equal(familleMeteo(95), 'orage');
  assert.equal(familleMeteo(73), 'neige');
  assert.equal(familleMeteo(61), 'pluie');
  assert.equal(familleMeteo(81), 'pluie');
  assert.equal(familleMeteo(45), 'brouillard');
  assert.equal(familleMeteo(3), 'couvert');
  assert.equal(familleMeteo(0), '');
  assert.equal(familleMeteo(null), '');
});

test('moment du jour : aube et crépuscule à ± 40 min, indéterminé sans lever ni coucher', () => {
  assert.equal(momentDuJour(8 * 60 + 40, '08:31', '16:58'), 'aube');
  assert.equal(momentDuJour(12 * 60, '08:31', '16:58'), 'jour');
  assert.equal(momentDuJour(17 * 60 + 20, '08:31', '16:58'), 'crepuscule');
  assert.equal(momentDuJour(22 * 60, '08:31', '16:58'), 'nuit');
  assert.equal(momentDuJour(12 * 60, null, '16:58'), '');
  assert.equal(momentDuJour(12 * 60, '18:00', '08:00'), '', 'coucher avant lever : illisible');
});

test('Pâques (Meeus) sur des années connues', () => {
  assert.equal(paques(2026), '2026-04-05');
  assert.equal(paques(2027), '2027-03-28');
  assert.equal(paques(2025), '2025-04-20');
});

test('écart en jours de calendrier, pas en durée', () => {
  assert.equal(ecartJours('2026-12-31', '2027-01-01'), 1);
  assert.equal(ecartJours('2026-03-28', '2026-03-30'), 2, 'passage à l’heure d’été sans effet');
});

test('fêtes nationales et saisons ; elles se cumulent ; fête locale si l’agenda en a une aujourd’hui', () => {
  assert.deepEqual(fetes(p('2026-12-22', '12:00', 2)), ['hiver', 'noel']);
  assert.deepEqual(fetes(p('2026-12-31', '12:00', 4)), ['nouvel-an']);
  assert.deepEqual(fetes(p('2026-07-14', '12:00', 2)), ['quatorze-juillet']);
  assert.deepEqual(fetes(p('2026-06-21', '12:00', 7)), ['ete', 'musique']);
  assert.deepEqual(fetes(p('2026-10-31', '12:00', 6)), ['halloween']);
  assert.deepEqual(fetes(p('2026-04-06', '12:00', 1)), ['paques'], 'lundi de Pâques 2026');
  assert.deepEqual(fetes(p('2026-04-08', '12:00', 3)), []);
  assert.deepEqual(fetes(p('2026-05-12', '12:00', 2), { feteLocale: true }), ['fete-locale']);
});

test('ambiance : la pluie efface le soleil, pas la guirlande ; la nuit garde les décors nocturnes', () => {
  const base = { lever: '08:31', coucher: '16:58' };
  assert.deepEqual(ambiance({ ...base, code: 0, minutes: 12 * 60, fetesDuJour: [] }).effets, ['soleil']);
  assert.deepEqual(ambiance({ ...base, code: 61, minutes: 12 * 60, fetesDuJour: ['noel'] }).effets, ['pluie', 'noel']);
  assert.deepEqual(ambiance({ ...base, code: 0, minutes: 22 * 60, fetesDuJour: ['noel', 'printemps'] }).effets, ['etoiles', 'noel']);
  assert.deepEqual(ambiance({ ...base, code: 1, minutes: 17 * 60, fetesDuJour: [] }).effets, ['etoiles-pales']);
  assert.deepEqual(ambiance({ lever: null, coucher: null, code: 0, minutes: 12 * 60, fetesDuJour: [] }).effets, [], 'sans lever ni coucher : ni soleil ni étoiles');
  assert.deepEqual(ambiance({ ...base, code: null, minutes: 12 * 60, fetesDuJour: [] }).effets, [], 'météo indisponible : rien d’inventé');
});

const HORAIRES = [
  { du: 'Lundi', au: 'Vendredi', plages: [{ debut: '09:00', fin: '12:00' }, { debut: '14:00', fin: '17:00' }] },
  { du: 'Samedi', au: 'Samedi', plages: [{ debut: '09:00', fin: '11:30' }] },
];

test('mairie : ouverte, fermée jusqu’à l’après-midi, jusqu’à demain, jusqu’à lundi', () => {
  assert.deepEqual(etatMairie(HORAIRES, p('2026-12-07', '10:00', 1)), { ouverte: true, jusqua: '12:00' });
  assert.deepEqual(etatMairie(HORAIRES, p('2026-12-07', '12:30', 1)), { ouverte: false, prochaine: { jour: 'aujourd’hui', heure: '14:00' } });
  assert.deepEqual(etatMairie(HORAIRES, p('2026-12-07', '17:00', 1)), { ouverte: false, prochaine: { jour: 'demain', heure: '09:00' } });
  assert.deepEqual(etatMairie(HORAIRES, p('2026-12-05', '12:00', 6)), { ouverte: false, prochaine: { jour: 'lundi', heure: '09:00' } });
});

test('mairie : horaires absents ou illisibles ⇒ null (« indisponible »), jamais « fermée »', () => {
  assert.equal(etatMairie(null, p('2026-12-07', '10:00', 1)), null);
  assert.equal(etatMairie([], p('2026-12-07', '10:00', 1)), null);
  assert.equal(etatMairie([{ du: 'Lun.', plages: [] }], p('2026-12-07', '10:00', 1)), null);
});

test('« Aujourd’hui », « Demain », « Dans N jours » en dates de Paris', () => {
  const now = new Date('2026-12-05T08:00:00Z');
  assert.equal(libelleJours('2026-12-05T18:00:00Z', now), 'Aujourd’hui');
  assert.equal(libelleJours('2026-12-05T23:30:00Z', now), 'Demain', '0 h 30 à Paris le 6');
  assert.equal(libelleJours('2026-12-09T10:00:00Z', now), 'Dans 4 jours');
});

test('heure insécable ; pictogramme météo selon le temps et la nuit', () => {
  assert.equal(heureFr('09:00'), '09 h 00');
  assert.equal(pictoMeteo(61, 'jour'), '🌧️');
  assert.equal(pictoMeteo(0, 'nuit'), '🌙');
  assert.equal(pictoMeteo(0, 'jour'), '☀️');
  assert.equal(pictoMeteo(null, 'jour'), '🌡️', 'météo indisponible : pas de soleil inventé');
});

test('numéros d’urgence : nationaux, uniques, chiffres seulement', () => {
  const numeros = URGENCES.map((u) => u.numero);
  assert.equal(new Set(numeros).size, numeros.length);
  for (const u of URGENCES) assert.match(u.numero, /^(\d{2,4}|0800\d{6})$/);
  for (const n of ['112', '15', '17', '18', '114']) assert.ok(numeros.includes(n), n);
});
