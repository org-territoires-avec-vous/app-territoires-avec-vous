// Catégories de MEL (décision 0065) : liste fermée identique en JS et en base,
// ordre et libellés de MAT, et rangement « parcourir = demander ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CATEGORIES_MEL, lireCategorie, lireIcone } from '../lib/mel-categories.js';
import { rangerParCategorie } from '../lib/mel.js';
import { modeles } from '../lib/mel-modeles.js';

test('liste de MAT, dans l’ordre de son arbre (data/mel-tree.json)', () => {
  assert.deepEqual(CATEGORIES_MEL.map((c) => c.id),
    ['urbanisme', 'urbanisme_demarches', 'enfance', 'administratif', 'dechets', 'numerique', 'divers']);
  assert.ok(CATEGORIES_MEL.every((c) => c.libelle && c.icone));
});

test('la base porte exactement la même liste (migration 0043)', () => {
  const sql = readFileSync(new URL('../db/migrations/0043_mel_categories.sql', import.meta.url), 'utf8');
  const liste = sql.match(/categorie IN \(([^)]*)\)/)[1].match(/'([a-z_]+)'/g).map((x) => x.slice(1, -1));
  assert.deepEqual(liste, CATEGORIES_MEL.map((c) => c.id));
  // Chaque modèle déjà ajouté à un territoire est rangé comme dans le fichier.
  for (const m of modeles()) assert.ok(sql.includes(`('${m.id}', '${m.categorie}', '${m.icone}')`), m.id);
});

test('lecture : absente = non rangée, inconnue = refusée', () => {
  assert.deepEqual(lireCategorie(undefined), { categorie: null });
  assert.deepEqual(lireCategorie(''), { categorie: null });
  assert.deepEqual(lireCategorie('dechets'), { categorie: 'dechets' });
  assert.ok(lireCategorie('autre').erreur);
  assert.ok(lireCategorie(3).erreur);
  assert.deepEqual(lireIcone('🏊'), { icone: '🏊' });
  assert.ok(lireIcone('<img>').erreur);
});

test('rangement : la réponse affichée est celle que MEL donnerait ; une fois ; catégories vides omises', () => {
  const entrees = [
    // Réponse propre de la commune, sans catégorie : elle l’emporte quand même.
    { id: 'c1', question: 'Faut-il une autorisation pour une piscine ?', motif: null, reponse: 'Réponse de la commune.', categorie: null },
    { id: 'p1', question: 'Faut-il une autorisation pour une piscine ?', motif: 'piscine', reponse: 'Réponse nationale à {commune}.', categorie: 'urbanisme', icone: '🏊' },
    { id: 'p2', question: 'Faut-il une autorisation pour un abri de jardin ?', motif: 'abri', reponse: 'Abri à {commune}.', categorie: 'urbanisme' },
    { id: 'p3', question: 'Abri de jardin : quelle démarche ?', motif: 'abri', reponse: 'Doublon.', categorie: 'urbanisme' },
    { id: 'p4', question: 'Comment faire mon passeport ?', motif: 'passeport', reponse: 'Passeport.', categorie: 'administratif', icone: '🛂' },
  ];
  const r = rangerParCategorie(entrees, CATEGORIES_MEL, 'Village');
  assert.deepEqual(r.map((c) => c.id), ['urbanisme', 'administratif']);
  assert.deepEqual(r[0].questions, [
    { id: 'c1', question: 'Faut-il une autorisation pour une piscine ?', icone: '🏊', reponse: 'Réponse de la commune.' },
    { id: 'p2', question: 'Faut-il une autorisation pour un abri de jardin ?', icone: null, reponse: 'Abri à Village.' },
  ]);
  assert.equal(r[1].libelle, 'Démarches Administratives');
});
