// Accueil par rubriques et fête du jour (décision 0033).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FETES, feteDuJour } from '../public/fete-du-jour.js';
import { grilleHtml, RUBRIQUES } from '../lib/pages.js';

test('fête du jour : 12 mois de 31 cases, jours inexistants à null, heure de Paris', () => {
  assert.equal(FETES.length, 12);
  for (const m of FETES) assert.equal(m.length, 31);
  for (const [mois, jours] of [[2, 30], [2, 31], [4, 31], [6, 31], [9, 31], [11, 31]]) assert.equal(FETES[mois - 1][jours - 1], null, `${jours}/${mois}`);
  assert.equal(feteDuJour(new Date('2026-12-06T12:00:00Z')), 'Nicolas');
  // 23 h 30 UTC le 6 décembre = 0 h 30 le 7 à Paris.
  assert.equal(feteDuJour(new Date('2026-12-06T23:30:00Z')), 'Ambroise');
  assert.equal(feteDuJour(new Date('2026-01-25T12:00:00Z')), 'Conversion de Paul', 'abréviations en toutes lettres');
  for (const f of FETES.flat()) if (f) assert.doesNotMatch(f, /'/, 'apostrophe typographique');
});

test('grille : tuiles rangées par rubrique dans l’ordre fixe, rubrique vide absente, lien externe dans « Liens utiles »', () => {
  const tuiles = [
    { libelle: 'Agenda', ancre: 'agenda', rubrique: 'actualite', icone: '📅', sous_titre: 'Manifestations' },
    { libelle: 'Bibliothèque', url: 'https://exemple.invalid/biblio', rubrique: null },
    { libelle: 'MEL', ancre: 'mel', rubrique: 'demarches', icone: '💬' },
  ];
  const html = grilleHtml(tuiles, '/c/');
  const titres = [...html.matchAll(/<h2 id="rubrique-(\w+)">/g)].map((m) => m[1]);
  assert.deepEqual(titres, ['demarches', 'actualite', 'liens']);
  assert.deepEqual(titres, RUBRIQUES.filter((r) => titres.includes(r)));
  assert.match(html, /href="\/c\/#agenda"[\s\S]*Manifestations/);
  assert.match(html, /href="https:\/\/exemple\.invalid\/biblio" rel="noopener" target="_blank"/);
});
