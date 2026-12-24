// Accueil par rubriques et fête du jour (décision 0033).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FETES, feteDuJour } from '../public/fete-du-jour.js';
import { grilleHtml, RUBRIQUES, P } from '../lib/pages.js';
import { lireGrille } from '../lib/accueil.js';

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

test('grille : rubriques dans l’ordre de leur première tuile, rubrique vide absente, lien externe dans la sienne', () => {
  const tuiles = [
    { libelle: 'Agenda', ancre: 'agenda', rubrique: 'actualite', icone: '📅', sous_titre: 'Manifestations' },
    { libelle: 'Bibliothèque', url: 'https://exemple.invalid/biblio', rubrique: null },
    { libelle: 'Portail famille', url: 'https://exemple.invalid/famille', rubrique: 'demarches' },
    { libelle: 'Marchés', ancre: 'marches', rubrique: 'actualite', icone: '🧺' },
    { libelle: 'MEL', ancre: 'mel', rubrique: 'demarches', icone: '💬' },
  ];
  const html = grilleHtml(tuiles, '/c/');
  const titres = [...html.matchAll(/<h2 id="rubrique-(\w+)">/g)].map((m) => m[1]);
  assert.deepEqual(titres, ['actualite', 'liens', 'demarches']);
  for (const r of RUBRIQUES) assert.ok(P.rubriques[r], `libellé de ${r}`);
  assert.match(html, /href="\/c\/#agenda"[\s\S]*Manifestations/);
  assert.match(html, /href="https:\/\/exemple\.invalid\/biblio" rel="noopener" target="_blank"/);
});

test('grille enregistrée : regroupée par catégorie, catégories dans l’ordre de leur première tuile', () => {
  const modules = new Map([['mel', 'demarches'], ['agenda', 'actualite'], ['marches', 'actualite']]);
  const lien = (rubrique) => ({ libelle: 'Lien', url: 'https://exemple.invalid/', rubrique });
  const { tuiles } = lireGrille([{ module: 'agenda' }, lien('demarches'), lien(undefined), { module: 'mel' }], modules, ['marches']);
  assert.deepEqual(tuiles.map((t) => [t.module, t.rubrique]), [
    ['agenda', 'actualite'], ['marches', 'actualite'], [null, 'demarches'], ['mel', 'demarches'], [null, 'liens'],
  ]);
  assert.match(lireGrille([lien('inconnue')], modules).erreur, /catégorie/);
});
