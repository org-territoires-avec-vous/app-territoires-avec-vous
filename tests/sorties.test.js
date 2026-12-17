// Sorties autour de nous (décision 0072) : lecture d’un événement OpenAgenda
// (lieu localisé ou non), dédoublonnage, agendas proposés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleDoublon, dedoublonner, lireAgendaSortie, lireModelesSorties, modelesSorties, sortiesProposees, versSorties } from '../lib/sorties.js';

const maintenant = new Date('2026-12-17T10:00:00Z');
const ev = (uid, extra = {}) => ({ uid, title: { fr: 'Concert' }, timings: [{ begin: '2026-12-20T19:00:00Z', end: '2026-12-20T21:00:00Z' }], ...extra });

test('un événement sans coordonnées n’est pas gardé, il est compté', () => {
  const r = versSorties([
    ev(1, { location: { latitude: 47.8, longitude: 1.7, city: 'Cléry', name: 'Église', address: '1 place' } }),
    ev(2, { location: { city: 'Orléans' } }),
    ev(3, { location: { latitude: '', longitude: '' } }),
    ev(4, { location: { latitude: 120, longitude: 1 } }),
    ev(5, { location: null }),
  ], '123', maintenant);
  assert.equal(r.sansLieu, 4);
  assert.equal(r.retenus.length, 1);
  const [s] = r.retenus;
  assert.equal(s.uid, '1');
  assert.equal(s.lieu, 'Église, 1 place');
  assert.equal(s.ville, 'Cléry');
  assert.equal(s.cle, '2026-12-20|concert');
  assert.equal(s.lien, 'https://openagenda.com/agendas/123/events/1');
});

test('statut de la source repris dans le titre, pas dans la clé', () => {
  const [s] = versSorties([ev(1, { status: 6, location: { latitude: 47, longitude: 1 } })], '1', maintenant).retenus;
  assert.equal(s.titre, 'Annulé — Concert');
  assert.equal(s.cle, '2026-12-20|concert');
});

test('dédoublonnage : même uid, ou même jour de Paris et même titre normalisé ; le premier l’emporte', () => {
  const a = { cle: cleDoublon('Fête de la musique !', '2027-06-21T18:00:00Z') };
  const b = { uid: '9', cle: cleDoublon('Fete de la Musique', '2027-06-21T20:00:00Z') };
  const c = { uid: '9', cle: cleDoublon('Autre titre', '2027-06-22T20:00:00Z') };
  const d = { uid: '10', cle: cleDoublon('Fête de la musique 2027 à Cléry', '2027-06-21T18:00:00Z') };
  // 23 h 30 UTC le 21 = le 22 à Paris : autre jour.
  const e = { uid: '11', cle: cleDoublon('Fête de la musique', '2027-06-21T23:30:00Z') };
  const r = dedoublonner([a, b, c, d, e]);
  assert.deepEqual(r.gardes, [a, d, e]);
  assert.equal(r.ecartes, 2);
});

test('agendas proposés : rattachés à un département, validés', () => {
  const m = modelesSorties();
  assert.ok(m.length >= 3 && m.every((x) => /^\d{1,12}$/.test(x.agenda)));
  assert.deepEqual(sortiesProposees(['45']).map((x) => x.id), m.filter((x) => x.departement === '45').map((x) => x.id));
  assert.deepEqual(sortiesProposees(['41']), []);
  assert.throws(() => lireModelesSorties([{ id: 'x', portee: { epci: '200070183' }, agenda: '1', nom: 'X', origine: 'o' }]), /département/);
  assert.throws(() => lireModelesSorties([{ id: 'x', portee: { departement: '45' }, agenda: 'abc', nom: 'X', origine: 'o' }]), /identifiant/);
});

test('saisie de l’intercommunalité : identifiant ou adresse, et un nom', () => {
  assert.deepEqual(lireAgendaSortie({ agenda: 'https://openagenda.com/agendas/42/events', nom: '  Office  de tourisme ' }).donnees, { agenda: '42', nom: 'Office de tourisme' });
  assert.ok(lireAgendaSortie({ agenda: '', nom: 'X' }).erreur);
  assert.ok(lireAgendaSortie({ agenda: 'https://exemple.invalid/agendas/42', nom: 'X' }).erreur);
  assert.ok(lireAgendaSortie({ agenda: '42' }).erreur);
});
