// Lecture iCal (T13) : lignes repliées, échappements, fuseaux, journées entières.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lireIcal, lireDate } from '../lib/ical.js';

const ICS = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Essai//FR',
  'BEGIN:VEVENT', 'UID:hiver@essai.invalid', 'DTSTART;TZID=Europe/Paris:20261210T190000', 'DTEND;TZID=Europe/Paris:20261210T210000',
  'SUMMARY:Conseil municipal\\, séance publique', 'LOCATION:Salle du conseil',
  'DESCRIPTION:Ordre du jour :\\nbudget\\; travaux. Une ligne très longue qui se',
  '  poursuit sur la ligne suivante', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:ete@essai.invalid', 'DTSTART;TZID="Europe/Paris":20260714T220000', 'SUMMARY:Feu d’artifice', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:utc@essai.invalid', 'DTSTART:20261201T080000Z', 'SUMMARY:En UTC', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:journee@essai.invalid', 'DTSTART;VALUE=DATE:20261225', 'SUMMARY:Noël', 'END:VEVENT',
  'BEGIN:VEVENT', 'SUMMARY:Sans identifiant', 'DTSTART:20261201T080000Z', 'END:VEVENT',
  'BEGIN:VEVENT', 'UID:sans-debut@essai.invalid', 'SUMMARY:Sans début', 'END:VEVENT',
  'END:VCALENDAR', '',
].join('\r\n');

test('événements lus, échappements et lignes repliées', () => {
  const e = lireIcal(ICS);
  assert.deepEqual(e.map((x) => x.uid), ['hiver@essai.invalid', 'ete@essai.invalid', 'utc@essai.invalid', 'journee@essai.invalid']);
  assert.equal(e[0].titre, 'Conseil municipal, séance publique');
  assert.equal(e[0].description, 'Ordre du jour :\nbudget; travaux. Une ligne très longue qui se poursuit sur la ligne suivante');
  assert.equal(e[0].lieu, 'Salle du conseil');
});

test('heure de Paris : UTC+1 en hiver, UTC+2 en été ; UTC tel quel ; journée entière', () => {
  const e = lireIcal(ICS);
  assert.equal(e[0].debut.instant.toISOString(), '2026-12-10T18:00:00.000Z');
  assert.equal(e[0].fin.instant.toISOString(), '2026-12-10T20:00:00.000Z');
  assert.equal(e[1].debut.instant.toISOString(), '2026-07-14T20:00:00.000Z');
  assert.equal(e[2].debut.instant.toISOString(), '2026-12-01T08:00:00.000Z');
  assert.equal(e[3].debut.journee, true);
  assert.equal(e[3].debut.instant.toISOString(), '2026-12-24T23:00:00.000Z');
});

test('changement d’heure : le bon décalage de part et d’autre des bascules ; fuseau inconnu = Paris', () => {
  assert.equal(lireDate('20260329T030000', { TZID: 'Europe/Paris' }).instant.toISOString(), '2026-03-29T01:00:00.000Z');
  assert.equal(lireDate('20261025T010000', { TZID: 'Europe/Paris' }).instant.toISOString(), '2026-10-24T23:00:00.000Z');
  assert.equal(lireDate('pas une date'), null);
  assert.equal(lireDate('20261201T080000', { TZID: 'Fuseau/Inconnu' }).instant.toISOString(), '2026-12-01T07:00:00.000Z');
});

test('pas un calendrier ⇒ erreur', () => {
  assert.throws(() => lireIcal('<html>'), /calendrier attendu/);
  assert.throws(() => lireIcal(null), /calendrier attendu/);
});
