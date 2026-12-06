// Import des déchetteries depuis Publidata (décision 0038) : conversion des
// horaires OpenStreetMap vers été/hiver, rien d’approximé.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { convertirReponse, identifiantService, lireRegle } from '../lib/publidata.js';
import { lireSite } from '../lib/dechetteries.js';
import { REPONSE } from './fixtures/publidata-dechetteries.js';

test('identifiant du service lu dans l’adresse du widget, https seulement', () => {
  assert.equal(identifiantService('https://mesdechets.exemple.invalid/AbC/collectes/253615/equipements/'), '253615');
  assert.equal(identifiantService('https://widgets.exemple.invalid/AbC/waste_collections/42/facilities/'), '42');
  assert.equal(identifiantService('253615'), '253615');
  assert.equal(identifiantService('http://exemple.invalid/AbC/collectes/1/'), null);
  assert.equal(identifiantService('https://exemple.invalid/autre/'), null);
  assert.equal(identifiantService(undefined), null);
});

test('règles opening_hours : mois, jours, plages ; jours fériés et dates à part', () => {
  assert.deepEqual(lireRegle('Mo,We-Sa 09:00-12:00'), { mois: null, jours: [1, 3, 4, 5, 6], plages: [{ ouverture: '09:00', fermeture: '12:00' }] });
  assert.deepEqual([...lireRegle('Jan-Mar,Oct-Dec Mo off').mois], [1, 2, 3, 10, 11, 12]);
  assert.deepEqual(lireRegle('Su-Mo 10:00-11:00').jours, [1, 7]);
  assert.deepEqual(lireRegle('PH off'), { feries: 'off' });
  assert.equal(lireRegle('2026 Aug 12-14 Mo 07:00-13:00').datee, true);
  assert.ok(lireRegle('Mo 12:00-09:00').erreur);
  assert.ok(lireRegle('sunrise-sunset').erreur);
});

test('sites convertis : saisons, bascules, déchets, avertissements nommés', () => {
  const { sites, refus } = convertirReponse(REPONSE, '2026-12-06');
  assert.deepEqual(sites.map((s) => s.site.nom), ['Déchetterie fictive A', 'Déchetterie fictive B']);
  assert.deepEqual(refus, [{ nom: 'Déchetterie fictive C', erreur: 'aucun horaire permanent lisible' }]);
  const [a, b] = sites;
  // B : été avril → septembre, hiver octobre → mars ; le mercredi d’été n’a que le matin (règle plus tardive).
  assert.equal(b.site.bascule_ete, '04-01');
  assert.equal(b.site.bascule_hiver, '10-01');
  assert.deepEqual(b.site.horaires_ete.filter((h) => h.jour === 3), [{ jour: 3, ouverture: '09:00', fermeture: '12:00' }]);
  assert.deepEqual(b.site.horaires_hiver.filter((h) => h.jour === 3).map((h) => h.ouverture), ['10:00', '14:00']);
  assert.equal(b.site.horaires_hiver.some((h) => h.jour === 2), false);
  // L’aménagement daté passé est ignoré ; celui à venir est signalé, pas importé.
  assert.equal(b.avertissements.length, 1);
  assert.match(b.avertissements[0], /aménagement daté non importé : « Travaux »/);
  // A : mêmes horaires toute l’année ; jours fériés signalés.
  assert.deepEqual(a.site.horaires_ete, a.site.horaires_hiver);
  assert.equal(a.site.horaires_ete.length, 6);
  assert.deepEqual(a.avertissements, ['fermée les jours fériés : à saisir en fermetures exceptionnelles']);
  // Les sites convertis passent la validation du modèle.
  for (const s of sites) assert.equal(lireSite(s.site).erreur, undefined);
  assert.equal(a.site.dechets_acceptes.length, 3);
});

test('réponse mal formée : erreur nommée, rien d’inventé', () => {
  assert.throws(() => convertirReponse({}, '2026-12-06'), /mal formée/);
});
