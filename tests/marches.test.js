// Marchés (T27) : dates de calendrier de Paris, jamais des durées (ADR-0031 de MAT).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ajouterJours, dateParis, jourIso, lireAnnulation, lireMarche, passages } from '../lib/marches.js';

test('date de Paris : minuit franchi en UTC, et aux deux changements d’heure', () => {
  assert.equal(dateParis(new Date('2026-12-12T22:59:00Z')), '2026-12-12');
  assert.equal(dateParis(new Date('2026-12-12T23:01:00Z')), '2026-12-13', '00 h 01 à Paris (UTC+1)');
  assert.equal(dateParis(new Date('2027-03-27T23:30:00Z')), '2027-03-28', 'nuit du passage à l’heure d’été');
  assert.equal(dateParis(new Date('2027-03-28T22:30:00Z')), '2027-03-29', '00 h 30 à Paris (UTC+2)');
  assert.equal(dateParis(new Date('2026-10-24T22:30:00Z')), '2026-10-25', '00 h 30 à Paris (UTC+2)');
  assert.equal(dateParis(new Date('2026-10-25T22:30:00Z')), '2026-10-25', '23 h 30 à Paris (UTC+1)');
});

test('jours : ajout et jour de la semaine sans dérive autour du changement d’heure', () => {
  assert.equal(ajouterJours('2027-03-27', 1), '2027-03-28');
  assert.equal(ajouterJours('2027-03-28', 1), '2027-03-29');
  assert.equal(ajouterJours('2026-10-24', 2), '2026-10-26');
  assert.equal(ajouterJours('2026-12-31', 1), '2027-01-01');
  assert.equal(jourIso('2027-03-28'), 7, 'dimanche');
  assert.equal(jourIso('2026-12-14'), 1, 'lundi');
});

const samedi = { jours: [6], annulations: [] };
test('passages : aujourd’hui, demain, cette semaine', () => {
  assert.deepEqual(passages(samedi, '2026-12-12').map((p) => [p.date, p.groupe]), [['2026-12-12', 'aujourdhui']]);
  assert.deepEqual(passages(samedi, '2026-12-11').map((p) => [p.date, p.groupe]), [['2026-12-12', 'demain']]);
  assert.deepEqual(passages(samedi, '2026-12-08').map((p) => [p.date, p.groupe, p.ecart]), [['2026-12-12', 'semaine', 4]]);
  assert.deepEqual(passages(samedi, '2026-12-13').map((p) => [p.date, p.ecart]), [['2026-12-19', 6]], 'septième jour, dernier de l’horizon');
  assert.equal(passages({ jours: [1, 2, 3, 4, 5, 6, 7] }, '2026-12-12').length, 7);
});

test('passages : le dimanche du passage à l’heure d’été compte, une seule fois', () => {
  assert.deepEqual(passages({ jours: [7] }, '2027-03-27').map((p) => [p.date, p.groupe]), [['2027-03-28', 'demain']]);
  assert.deepEqual(passages({ jours: [7] }, '2026-10-25').map((p) => [p.date, p.groupe]), [['2026-10-25', 'aujourdhui']]);
});

test('passages : période (bornes comprises) et date annulée qui reste, marquée', () => {
  const m = { jours: [3, 6], du: '2026-12-01', au: '2026-12-12', annulations: [{ date: '2026-12-09', motif: 'Travaux' }] };
  assert.deepEqual(passages(m, '2026-12-07').map((p) => [p.date, p.annule, p.motif]),
    [['2026-12-09', true, 'Travaux'], ['2026-12-12', false, null]]);
  assert.deepEqual(passages(m, '2026-12-13'), [], 'après la fin de période');
  assert.deepEqual(passages({ ...m, du: '2026-12-12', au: '2026-12-31' }, '2026-12-07').map((p) => p.date), ['2026-12-12'], 'avant le début');
});

test('saisie : refus explicites', () => {
  const ok = { nom: 'Marché', lieu: 'Place', jours: [6], heure_debut: '08:00', heure_fin: '12:30' };
  assert.deepEqual(lireMarche(ok).donnees.jours, [6]);
  assert.equal(lireMarche(ok).donnees.du, null);
  assert.match(lireMarche({ ...ok, jours: [] }).erreur, /jour/);
  assert.match(lireMarche({ ...ok, jours: [8] }).erreur, /jour/);
  assert.match(lireMarche({ ...ok, heure_fin: '07:00' }).erreur, /fin/);
  assert.match(lireMarche({ ...ok, heure_debut: '8h' }).erreur, /HH:MM/);
  assert.match(lireMarche({ ...ok, du: '2026-12-01' }).erreur, /période/);
  assert.match(lireMarche({ ...ok, du: '2026-12-10', au: '2026-12-01' }).erreur, /période/);
  assert.match(lireMarche({ ...ok, du: '2026-02-30', au: '2026-03-01' }).erreur, /période/, 'date inexistante');
  assert.match(lireMarche({ ...ok, latitude: 47.8 }).erreur, /coordonnées/);
  assert.match(lireMarche({ ...ok, nom: ' ' }).erreur, /nom/);
  assert.match(lireAnnulation({ date: '2026-12-12', motif: '' }).erreur, /motif/);
  assert.deepEqual(lireAnnulation({ date: '2026-12-12', motif: ' Gel ' }).donnees, { date: '2026-12-12', motif: 'Gel' });
});
