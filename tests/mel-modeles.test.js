// Modèles de FAQ du territoire (décision 0060) : le fichier se charge, chaque
// modèle répond à sa question type, rien de Mézières, liens cliquables, et un
// modèle n’est proposé qu’à son département ou à son intercommunalité.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lireModeles, modeles, modelesPour } from '../lib/mel-modeles.js';
import { normaliser } from '../lib/mel.js';

const QUESTIONS = {
  'bruit-loiret': ['À quelle heure puis-je tondre le dimanche ?', 'Mon voisin fait du bruit la nuit'],
  'fibre-loiret': ['Comment avoir la fibre dans ma maison neuve ?', 'Suis-je éligible à la fibre ?'],
  'dechetteries-cctvl': ['Comment accéder à la déchetterie ?', 'Faut-il une carte pour la déchetterie ?'],
  'spanc-cctvl': ['Qui contrôle ma fosse septique ?', 'Contrôle du SPANC'],
  'opah-cctvl': ['Aides pour la rénovation de mon logement', 'OPAH'],
  'laep-cctvl': ['C’est quoi le LAEP ?', 'lieu d’accueil enfants parents'],
};

test('le fichier se charge : identifiants uniques, motifs lisibles, une portée chacun', () => {
  const m = modeles();
  assert.deepEqual(m.map((x) => x.id).sort(), Object.keys(QUESTIONS).sort());
});

test('chaque modèle répond à ses questions types', () => {
  for (const m of modeles()) {
    for (const q of QUESTIONS[m.id]) assert.ok(new RegExp(m.motif).test(normaliser(q)), `${m.id} : ${q}`);
  }
});

test('la fibre du Loiret laisse l’aide au raccordement à la FAQ nationale', () => {
  const fibre = modeles().find((m) => m.id === 'fibre-loiret');
  assert.ok(!new RegExp(fibre.motif).test(normaliser('Une aide pour les travaux de raccordement à la fibre ?')));
  assert.ok(!new RegExp(fibre.motif).test(normaliser('J’ai une attestation d’échec de raccordement fibre')));
});

test('rien de propre à Mézières, apostrophe typographique, liens https suivis d’une espace ou en fin de texte', () => {
  for (const m of modeles()) {
    for (const champ of ['question', 'reponse']) {
      assert.doesNotMatch(m[champ], /M[ée]zi[èe]res|02 38 45 61 76/, `${m.id} : ${champ}`);
      assert.doesNotMatch(m[champ], /'/, `${m.id} : apostrophe droite`);
    }
    for (const lien of m.reponse.matchAll(/https?:\/\/\S+/g)) {
      assert.match(lien[0], /^https:\/\//, `${m.id} : ${lien[0]}`);
      assert.doesNotMatch(lien[0], /[).,;:]$/, `${m.id} : ponctuation avalée dans ${lien[0]}`);
    }
    // LAEP : ni jour ni horaire recopié (MAT ADR-0028).
    if (m.id === 'laep-cctvl') assert.doesNotMatch(m.reponse, /lundi|mardi|mercredi|jeudi|vendredi|samedi|\d{1,2} ?h ?\d{0,2}/i);
  }
});

test('portée : département ou SIREN, jamais ailleurs', () => {
  const ids = (t) => modelesPour(t).map((m) => m.id).sort();
  assert.deepEqual(ids({ siren: '999999999', departements: ['45 '] }), ['bruit-loiret', 'fibre-loiret']);
  assert.deepEqual(ids({ siren: '200070183', departements: ['45'] }), Object.keys(QUESTIONS).sort());
  assert.deepEqual(ids({ siren: '999999999', departements: ['41', '18'] }), []);
});

test('fichier invalide refusé au chargement', () => {
  const ok = { id: 'x', portee: { departement: '45' }, origine: 'o', question: 'q', motif: 'a', reponse: 'r', categorie: 'divers' };
  assert.equal(lireModeles([ok]).length, 1);
  assert.throws(() => lireModeles([ok, ok]), /double/);
  assert.throws(() => lireModeles([{ ...ok, portee: { departement: '45', epci: '200070183' } }]), /portée/);
  assert.throws(() => lireModeles([{ ...ok, portee: {} }]), /portée/);
  assert.throws(() => lireModeles([{ ...ok, motif: '(' }]), /Invalid regular expression/);
  assert.throws(() => lireModeles([{ ...ok, reponse: '' }]), /reponse/);
  // Catégorie de MEL obligatoire et dans la liste fermée (décision 0065).
  assert.throws(() => lireModeles([{ ...ok, categorie: undefined }]), /catégorie/);
  assert.throws(() => lireModeles([{ ...ok, categorie: 'inconnue' }]), /catégorie/);
  assert.throws(() => lireModeles([{ ...ok, icone: '<b>' }]), /pictogramme/);
});
