// Client geo.api.gouv.fr (T06), sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recupererEpci, slugifier } from '../lib/geo.js';
import { SIREN_FICTIF, COMMUNES, fauxFetch } from './fixtures/geo-epci.js';

test('EPCI et communes : INSEE, codes postaux, population, mairie [lon, lat] → latitude/longitude', async () => {
  const journal = [];
  const d = await recupererEpci(SIREN_FICTIF, { fetch: fauxFetch(undefined, journal) });
  assert.equal(d.nom, 'CC fictive du Val');
  assert.deepEqual(d.communes[0], {
    code_insee: '99601', nom: 'Mézières-fictive-lez-Val', codes_postaux: ['99370'], population: 1102,
    departement: '99', latitude: 47.8121, longitude: 1.8012,
  });
  assert.match(journal[1], /fields=nom,code,codesPostaux,population,mairie,codeDepartement/);
});

test('mairie inconnue : coordonnées NULL, pas le centre géométrique', async () => {
  const d = await recupererEpci(SIREN_FICTIF, { fetch: fauxFetch() });
  const c = d.communes.find((x) => x.code_insee === '99603');
  assert.equal(c.latitude, null);
  assert.equal(c.longitude, null);
  assert.deepEqual(c.codes_postaux, ['99130', '99131']);
});

test('réponse en erreur ou mal formée : refusée, rien à écrire', async () => {
  await assert.rejects(recupererEpci('12345', { fetch: fauxFetch() }), /SIREN invalide/);
  await assert.rejects(recupererEpci('999000602', { fetch: fauxFetch() }), /HTTP 404/);
  await assert.rejects(recupererEpci(SIREN_FICTIF, { fetch: fauxFetch({ epci: { nom: 'x', code: SIREN_FICTIF }, communes: [{ nom: 'x', code: 'abc' }] }) }), /mal formée/);
  await assert.rejects(recupererEpci(SIREN_FICTIF, { fetch: fauxFetch({ epci: { nom: 'x', code: SIREN_FICTIF }, communes: [] }) }), /aucune commune/);
  await assert.rejects(recupererEpci(SIREN_FICTIF, { fetch: fauxFetch({ epci: { nom: 'x', code: '000000000' }, communes: COMMUNES }) }), /EPCI mal formé/);
});

test('adresse (slug) dérivée du nom', () => {
  assert.equal(slugifier('Mézières-lez-Cléry'), 'mezieres-lez-clery');
  assert.equal(slugifier('Saint-Œuf-fictif'), 'saint-oeuf-fictif');
  assert.equal(slugifier("L’Isle  d'Abeau"), 'l-isle-d-abeau');
});
