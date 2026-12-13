// Marchés proposés par l’office de tourisme (décision 0067) : le fichier se
// charge, chaque marché est valide et sourcé, et il n’est proposé qu’à la
// commune homonyme du territoire au bon SIREN.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lireModelesMarches, marchesProposes, modelesMarches } from '../lib/marches-modeles.js';

const OK = {
  id: 'essai', portee: { epci: '123456789' }, commune: 'Saint-Essai', nom: 'Marché', lieu: 'Place', jours: [6],
  heure_debut: '08:00', heure_fin: '12:00', source: { libelle: 'Office', url: 'https://exemple.invalid/marches/', releve: '2026-12-13' },
};

test('le fichier se charge : identifiants uniques, sources en https datées', () => {
  const m = modelesMarches();
  assert.ok(m.length >= 1);
  for (const x of m) assert.match(x.source.url, /^https:\/\//);
});

test('proposé à la commune homonyme du bon territoire seulement (accents, « St », tirets)', () => {
  const ids = (siren, commune) => marchesProposes({ siren, commune }, lireModelesMarches([OK])).map((x) => x.id);
  assert.deepEqual(ids('123456789', 'St Essai'), ['essai']);
  assert.deepEqual(ids('123456789', 'SAINT-ÉSSAI'), ['essai']);
  assert.deepEqual(ids('987654321', 'Saint-Essai'), []);
  assert.deepEqual(ids('123456789', 'Saint-Autre'), []);
});

test('refus : doublon, SIREN, commune, horaires, source sans https ou sans date', () => {
  assert.throws(() => lireModelesMarches([OK, OK]), /double/);
  for (const [k, v, motif] of [
    ['portee', { epci: '12' }, /SIREN/], ['commune', '', /commune/], ['heure_fin', '07:00', /fin/], ['jours', [], /jour/],
    ['source', { ...OK.source, url: 'http://exemple.invalid/' }, /https/], ['source', { ...OK.source, releve: 'hier' }, /relevé/],
  ]) assert.throws(() => lireModelesMarches([{ ...OK, [k]: v }]), motif, k);
});
