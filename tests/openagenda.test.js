// OpenAgenda (décision 0066), sans réseau : identifiant, lieu dans la commune,
// occurrence affichée, statut, lien public, champs par langue.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dansLaCommune, lireIdentifiant, normaliserNom, prochainHoraire, versPublications } from '../lib/openagenda.js';

const COMMUNE = { code_insee: '99001', nom: 'Saint-Fictif-lès-Bois' };
const MAINTENANT = new Date('2026-12-13T10:00:00Z');

test('identifiant : nombre, ou adresse OpenAgenda qui le contient ; rien d’autre', () => {
  assert.deepEqual(lireIdentifiant('12345678'), { agenda: '12345678' });
  assert.deepEqual(lireIdentifiant(12345678), { agenda: '12345678' });
  assert.deepEqual(lireIdentifiant('https://openagenda.com/agendas/12345678/events.v2.ics'), { agenda: '12345678' });
  assert.deepEqual(lireIdentifiant('https://api.openagenda.com/v2/agendas/42/events'), { agenda: '42' });
  assert.deepEqual(lireIdentifiant(null), { agenda: null });
  for (const v of ['office-de-tourisme', 'https://exemple.invalid/agendas/12', 'http://openagenda.com/agendas/12', '12 34', true]) {
    assert.ok(lireIdentifiant(v).erreur, String(v));
  }
});

test('lieu : code INSEE d’abord, sinon nom de la ville (accents, tirets, « St »)', () => {
  assert.equal(normaliserNom('St-Fictif-lès-Bois'), normaliserNom('Saint Fictif les Bois'));
  assert.ok(dansLaCommune({ insee: '99001', city: 'Autre nom' }, COMMUNE), 'le code INSEE fait foi');
  assert.ok(!dansLaCommune({ insee: '99002', city: 'Saint-Fictif-lès-Bois' }, COMMUNE), 'code INSEE d’une autre commune');
  assert.ok(dansLaCommune({ city: 'ST FICTIF LES BOIS' }, COMMUNE));
  assert.ok(!dansLaCommune({ city: 'Fictif' }, COMMUNE));
  assert.ok(!dansLaCommune({}, COMMUNE));
  assert.ok(!dansLaCommune(null, COMMUNE));
});

test('occurrence : la première non terminée ; à défaut, la prochaine annoncée', () => {
  const ev = { timings: [
    { begin: '2026-12-01T18:00:00+01:00', end: '2026-12-01T20:00:00+01:00' },
    { begin: '2026-12-20T18:00:00+01:00', end: '2026-12-20T20:00:00+01:00' },
    { begin: '2026-12-13T09:00:00+01:00', end: '2026-12-13T19:00:00+01:00' },
  ] };
  assert.equal(prochainHoraire(ev, MAINTENANT).debut.toISOString(), '2026-12-13T08:00:00.000Z', 'en cours : retenue');
  assert.equal(prochainHoraire({ nextTiming: { begin: '2027-01-05T10:00:00+01:00' } }, MAINTENANT).debut.toISOString(), '2027-01-05T09:00:00.000Z');
  assert.equal(prochainHoraire({ timings: [{ begin: 'n’importe quoi' }] }, MAINTENANT), null);
});

test('publications : seulement dans la commune ; statut dans le titre ; lien public ; texte par langue', () => {
  const evenements = [
    { uid: 1, slug: 'marche-de-noel', originAgenda: { slug: 'office-fictif' }, status: 1, title: 'Marché de Noël',
      description: 'Courte', longDescription: 'Longue description', location: { insee: '99001', name: 'Place de l’église', address: '1 place de l’Église' },
      timings: [{ begin: '2026-12-14T10:00:00+01:00', end: '2026-12-14T18:00:00+01:00' }] },
    { uid: 2, title: { fr: 'Concert', en: 'Concert EN' }, status: 6, location: { city: 'Saint-Fictif-lès-Bois' },
      timings: [{ begin: '2026-12-15T20:00:00+01:00' }] },
    { uid: 3, title: 'Ailleurs', location: { insee: '99002' }, timings: [{ begin: '2026-12-15T20:00:00+01:00' }] },
    { uid: 4, title: 'Sans lieu', timings: [{ begin: '2026-12-15T20:00:00+01:00' }] },
    { uid: 5, title: '', location: { insee: '99001' }, timings: [{ begin: '2026-12-15T20:00:00+01:00' }] },
  ];
  const { retenus, ailleurs } = versPublications(evenements, '777', COMMUNE, MAINTENANT);
  assert.equal(ailleurs, 2);
  assert.deepEqual(retenus.map((r) => r.source), ['openagenda:777:1', 'openagenda:777:2']);
  assert.equal(retenus[0].titre, 'Marché de Noël');
  assert.equal(retenus[0].lieu, 'Place de l’église, 1 place de l’Église');
  assert.match(retenus[0].corps, /^Longue description\n\nSource : OpenAgenda — https:\/\/openagenda\.com\/office-fictif\/events\/marche-de-noel$/);
  assert.equal(retenus[1].titre, 'Annulé — Concert');
  assert.match(retenus[1].corps, /https:\/\/openagenda\.com\/agendas\/777\/events\/2$/);
  assert.equal(retenus[1].fin, null);
});
