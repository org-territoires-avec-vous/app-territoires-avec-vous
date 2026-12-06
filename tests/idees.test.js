// Boîte à idées (décision 0040) : validation des entrées, sans base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lireIdee, lireSuiteIdee } from '../lib/idees.js';

test('une idée : 5 à 500 caractères, catégorie connue', () => {
  assert.deepEqual(lireIdee({ texte: '  Un abri vélo  ', categorie: 'mobilite' }), { idee: { texte: 'Un abri vélo', categorie: 'mobilite' } });
  assert.ok(lireIdee({ texte: 'abc', categorie: 'autre' }).erreur);
  assert.ok(lireIdee({ texte: 'x'.repeat(501), categorie: 'autre' }).erreur);
  assert.ok(lireIdee({ texte: 'Une idée valable', categorie: 'toString' }).erreur, 'pas de clé héritée');
  assert.ok(lireIdee({ texte: 42, categorie: 'autre' }).erreur);
});

test('suite donnée par la mairie : statut connu ou nul, masquage booléen', () => {
  assert.deepEqual(lireSuiteIdee({ statut: 'retenue', commentaire: ' Oui ', masquee: false }), { suite: { statut: 'retenue', commentaire: 'Oui', masquee: false } });
  assert.deepEqual(lireSuiteIdee({ statut: null, commentaire: '', masquee: true }), { suite: { statut: null, commentaire: null, masquee: true } });
  assert.ok(lireSuiteIdee({ statut: 'adoptee', masquee: false }).erreur);
  assert.ok(lireSuiteIdee({ statut: 'etude', masquee: 'non' }).erreur);
  assert.ok(lireSuiteIdee({ statut: 'etude', commentaire: 'x'.repeat(1001), masquee: false }).erreur);
});
