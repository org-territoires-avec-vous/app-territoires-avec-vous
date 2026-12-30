// Formulaire d’arrivée (T20) : calendrier en jours de calendrier, saisies validées, QR code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendrier, lireLancement, lireFaq, qrSvg, ETAPES } from '../lib/arrivee.js';

test('calendrier : dates de calendrier, y compris au changement d’heure', () => {
  // Passage à l’heure d’été le 28 mars 2027 : aucun jour ne glisse.
  assert.deepEqual(calendrier('2027-04-10').map((j) => j.date), ['2027-03-11', '2027-03-26', '2027-04-03', '2027-04-10', '2027-05-10']);
  assert.equal(calendrier(null), null);
});

test('saisies : date réelle, FAQ de 10 questions au plus', () => {
  assert.deepEqual(lireLancement('2028-02-29'), { date: '2028-02-29' });
  assert.ok(lireLancement('2027-02-29').erreur);
  assert.ok(lireLancement('01/03/2027').erreur);
  assert.deepEqual(lireLancement(null), { date: null });
  assert.ok(lireFaq(Array(11).fill({ question: 'q', reponse: 'r' })).erreur);
  assert.ok(lireFaq([{ question: ' ', reponse: 'r' }]).erreur);
  assert.deepEqual(lireFaq([{ question: ' Q ', reponse: ' R ' }]), { entrees: [{ question: 'Q', reponse: 'R' }] });
});

test('QR code : SVG carré, accessible, libellé échappé', () => {
  const svg = qrSvg('https://exemple.essai.invalid/a/?x="1"');
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d+) \1" role="img"/);
  assert.ok(!svg.includes('"1"'), 'guillemets échappés');
});

test('étapes : six obligatoires, dans l’ordre du formulaire', () => {
  assert.deepEqual(ETAPES.filter((e) => e.obligatoire).map((e) => e.code), ['contrat', 'identite', 'adresse', 'admins', 'fiche', 'signalements']);
});
