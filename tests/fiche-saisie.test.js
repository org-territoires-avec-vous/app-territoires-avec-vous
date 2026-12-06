// Saisie de la fiche par la mairie depuis la console (décision 0036) : seuls
// adresse, téléphone, e-mail et horaires ; valeurs refusées plutôt que corrigées.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lireSaisie } from '../lib/preremplissage.js';

test('champs acceptés, jours normalisés, « au » par défaut', () => {
  const s = lireSaisie({ telephone: ' 01 02 03 04 05 ', email: 'mairie@exemple.invalid', horaires: [{ du: 'Lundi', plages: [{ debut: '09:00', fin: '12:00' }] }] });
  assert.deepEqual(s.valeurs, {
    telephone: '01 02 03 04 05', email: 'mairie@exemple.invalid',
    horaires: [{ du: 'lundi', au: 'lundi', plages: [{ debut: '09:00', fin: '12:00' }] }],
  });
});

test('un champ vidé vaut null (il redevient « indisponible »)', () => {
  assert.deepEqual(lireSaisie({ telephone: '', adresse_mairie: null, horaires: [] }).valeurs, { telephone: null, adresse_mairie: null, horaires: null });
});

test('refus : rien, téléphone, e-mail, horaires mal formés', () => {
  assert.ok(lireSaisie({}).erreur);
  assert.ok(lireSaisie({ elus: [] }).erreur, 'champ hors liste ignoré : rien à écrire');
  assert.ok(lireSaisie({ telephone: 'appelez-nous' }).erreur);
  assert.ok(lireSaisie({ email: 'pas-un-email' }).erreur);
  assert.ok(lireSaisie({ horaires: [{ du: 'lundi', plages: [{ debut: '14:00', fin: '12:00' }] }] }).erreur, 'fin avant début');
  assert.ok(lireSaisie({ horaires: [{ du: 'funday', plages: [{ debut: '09:00', fin: '12:00' }] }] }).erreur);
  assert.ok(lireSaisie({ horaires: [{ du: 'lundi', plages: [] }] }).erreur);
});
