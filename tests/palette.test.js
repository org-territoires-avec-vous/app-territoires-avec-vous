// Palette fermée (T09, décision 0011) : chaque couleur passe AA, en clair et en
// sombre, pour le texte courant (4,5:1) et les grands textes et composants (3:1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PALETTE, contraste, HEX } from '../lib/palette.js';

test('contraste : valeurs de référence WCAG', () => {
  assert.equal(contraste('#000000', '#ffffff').toFixed(0), '21');
  assert.equal(contraste('#ffffff', '#ffffff'), 1);
  assert.equal(contraste('#767676', '#ffffff').toFixed(2), '4.54');
});

test('palette de 8 à 12 couleurs, codes uniques, valeurs hexadécimales', () => {
  assert.ok(PALETTE.length >= 8 && PALETTE.length <= 12);
  assert.equal(new Set(PALETTE.map((p) => p.code)).size, PALETTE.length);
  for (const p of PALETTE) {
    assert.match(p.code, /^[a-z]+$/);
    for (const j of [p.jetons, p.jetons.sombre]) {
      for (const k of ['principale', 'sur_principale', 'texte', 'fond']) assert.match(j[k], HEX, `${p.code}.${k}`);
    }
  }
});

for (const p of PALETTE) {
  for (const [mode, j] of [['clair', p.jetons], ['sombre', p.jetons.sombre]]) {
    test(`${p.libelle} (${mode}) : AA texte et grands textes`, () => {
      assert.ok(contraste(j.texte, j.fond) >= 4.5, `texte sur fond : ${contraste(j.texte, j.fond).toFixed(2)}`);
      assert.ok(contraste(j.sur_principale, j.principale) >= 4.5, `texte sur principale : ${contraste(j.sur_principale, j.principale).toFixed(2)}`);
      assert.ok(contraste(j.principale, j.fond) >= 3, `principale sur fond : ${contraste(j.principale, j.fond).toFixed(2)}`);
    });
  }
}
