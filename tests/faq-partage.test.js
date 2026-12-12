// FAQ partagée (T28) : rapprochement par mots porteurs, sans réseau.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { communesAyantReponse, lireRefus, lireValidation, memeQuestion, suggestions } from '../lib/faq-partage.js';

test('même question : mots porteurs inclus, accents et ponctuation ignorés', () => {
  assert.ok(memeQuestion('Où déposer les encombrants ?', 'Comment déposer mes encombrants'));
  assert.ok(memeQuestion('Horaires de la bibliothèque', 'Quels sont les horaires de la bibliotheque municipale ?'));
  assert.ok(!memeQuestion('Horaires de la mairie', 'Horaires de la bibliothèque'));
  assert.ok(!memeQuestion('Encombrants', 'Encombrants'), 'un seul mot porteur ne suffit pas');
});

test('communes ayant leur réponse : hors origine, actives, sans doublon, triées', () => {
  const e = [
    { commune_id: 'a', commune: 'Alpha', question: 'Déposer les encombrants', active: true },
    { commune_id: 'b', commune: 'Bêta', question: 'Encombrants : où les déposer ?', active: true },
    { commune_id: 'b', commune: 'Bêta', question: 'Déposer encombrants', active: true },
    { commune_id: 'c', commune: 'Gamma', question: 'Déposer les encombrants', active: false },
  ];
  assert.deepEqual(communesAyantReponse('Où déposer les encombrants ?', e, 'a'), ['Bêta']);
});

test('suggestions : au moins deux communes, hors entrée du territoire et proposition en attente', () => {
  const e = [
    { commune_id: 'a', commune: 'Alpha', question: 'Horaires bibliothèque', active: true },
    { commune_id: 'b', commune: 'Bêta', question: 'Horaires de la bibliothèque ?', active: true },
    { commune_id: 'a', commune: 'Alpha', question: 'Salle des fêtes location', active: true },
    { commune_id: 'a', commune: 'Alpha', question: 'Location salle des fêtes', active: true },
  ];
  assert.deepEqual(suggestions(e), [{ question: 'Horaires bibliothèque', communes: ['Alpha', 'Bêta'] }]);
  assert.deepEqual(suggestions(e, { territoire: [{ question: 'Bibliothèque : horaires' }] }), []);
  assert.deepEqual(suggestions(e, { enAttente: [{ question: 'Horaires de la bibliothèque' }] }), []);
});

test('validation et refus', () => {
  assert.ok(lireValidation({ question: 'Q', reponse: '' }).erreur);
  assert.deepEqual(lireValidation({ question: ' Q ', reponse: ' R {commune} ' }), { question: 'Q', reponse: 'R {commune}' });
  assert.ok(lireRefus({ motif: '  ' }).erreur);
  assert.deepEqual(lireRefus({ motif: ' Local ' }), { motif: 'Local' });
});
