// Contrat de sous-traitance (décision 0095) : texte, mise en forme, PDF.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTRAT, blocs, contratCourant, empreinteTexte, htmlContrat, lireAcceptation, lireGabarit, pdfContrat, texteContrat } from '../lib/contrat.js';

const ENV = { EXPLOITANT_NOM: 'Exploitant d’essai', EXPLOITANT_ADRESSE: '1 rue, Essai', EXPLOITANT_REPRESENTANT: 'Camille Essai' };
const contrat = contratCourant(ENV);

test('sans exploitant complet, aucun contrat proposé', () => {
  assert.equal(contratCourant({}), null);
  for (const k of Object.keys(ENV)) assert.equal(contratCourant({ ...ENV, [k]: ' ' }), null, k);
  assert.match(contrat.exploitant, /^Exploitant d’essai, 1 rue, Essai, représenté par Camille Essai$/);
});

test('texte : tous les champs remplis, aucun crochet ni accolade laissé', () => {
  const t = texteContrat(contrat, { commune: 'Essai', adresse: null });
  assert.doesNotMatch(t, /[[\]{}]/);
  assert.match(t, /commune de Essai, adresse de la mairie/);
  assert.match(t, /représenté par Camille Essai/);
  assert.throws(() => lireGabarit('# sans en-tête'), /1ʳᵉ ligne/);
});

// Changer le texte sans changer sa version ferait vivre deux contrats sous un même numéro.
test('texte modifié ⇒ version et empreinte à changer ensemble', () => {
  const EMPREINTES = { 1: 'fe17a63e63f386ef9a8a7b060ca0b33fd5b1e576e2ce9c415e94839b0ab30e7c' };
  assert.equal(empreinteTexte(CONTRAT.gabarit), EMPREINTES[CONTRAT.version], 'texte modifié : augmenter « version » puis noter ici sa nouvelle empreinte');
});

test('mise en forme : une valeur saisie ne peut pas injecter de balise', () => {
  const h = htmlContrat(texteContrat(contrat, { commune: '<img src=x onerror=1> A | B **', adresse: '"x"' }));
  assert.doesNotMatch(h, /<img/);
  assert.match(h, /<strong>violation|<strong>notifie toute violation/);
  assert.equal(blocs(CONTRAT.gabarit).filter((b) => b.type === 'table').length, 2);
  assert.doesNotMatch(h, /\*\*|\|/);
});

test('durées de l’annexe 1 : les mêmes que celles affichées aux habitants', () => {
  const habitant = JSON.stringify(JSON.parse(readFileSync(new URL('../i18n/fr.json', import.meta.url), 'utf8')));
  for (const [c, h] of [['1 mois après la clôture', '1 mois après sa clôture'], ['1 an après la réponse', '1 an après la réponse de la mairie'], ['30 jours', '30 jours']]) {
    assert.ok(CONTRAT.gabarit.includes(c), c);
    assert.ok(habitant.includes(h), h);
  }
});

test('acceptation : nom, qualité, habilitation et cases exigés', () => {
  const b = { nom: 'Camille Essai', qualite: 'maire', lu: true, habilite: true, version: '1', empreinte: 'x' };
  assert.equal(lireAcceptation(b).donnees.habilitation, null);
  for (const [cle, v] of [['nom', ''], ['qualite', 'toString'], ['qualite', 'adjoint'], ['lu', false], ['habilite', 'true']]) assert.ok(lireAcceptation({ ...b, [cle]: v }).erreur, cle);
  assert.equal(lireAcceptation({ ...b, qualite: 'adjoint', habilitation: ' Arrêté  2026-12 ' }).donnees.habilitation, 'Arrêté 2026-12');
  assert.ok(lireAcceptation(undefined).erreur);
});

test('PDF : fichier valide, avec ou sans acceptation', async () => {
  const texte = texteContrat(contrat, { commune: 'Essai', adresse: 'Place' });
  const base = { texte, version: '1', projet: true, commune: 'Essai' };
  const accepte = await pdfContrat({ ...base, acceptation: { version: '1', projet: true, nom: 'Camille', qualite: 'maire', email: 'a@essai.invalid', accepte_le: new Date(), empreinte: empreinteTexte(texte) } });
  for (const p of [await pdfContrat(base), accepte]) {
    assert.equal(p.subarray(0, 5).toString(), '%PDF-');
    assert.ok(p.length > 5000);
  }
});
