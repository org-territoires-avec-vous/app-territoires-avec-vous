// Petite icône de notification (badge Android) : initiales de la commune
// découpées dans un rond, PNG valide, transparence seule significative.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { badgePng, initiales } from '../lib/badge.js';

test('initiales : trois lettres, sans accent ni tiret', () => {
  assert.equal(initiales('Meung-sur-Loire'), 'MEU');
  assert.equal(initiales('Mézières-lez-Cléry'), 'MEZ');
  assert.equal(initiales('Saint-Ay'), 'SAI');
  assert.equal(initiales('Ô'), 'O');
  assert.equal(initiales(null), '');
});

test('badge : PNG 96 × 96, rond plein, lettres découpées, coins transparents', () => {
  const png = badgePng('Meung-sur-Loire');
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.readUInt32BE(16), 96);
  assert.equal(png.readUInt32BE(20), 96);
  const debut = png.indexOf('IDAT') + 4;
  const brut = inflateSync(png.subarray(debut, debut + png.readUInt32BE(debut - 8)));
  const alpha = (x, y) => brut[y * (96 * 4 + 1) + 1 + x * 4 + 3];
  assert.equal(alpha(0, 0), 0, 'coin hors du rond');
  assert.equal(alpha(48, 8), 255, 'haut du rond plein');
  const centre = [];
  for (let x = 20; x < 76; x++) centre.push(alpha(x, 48));
  assert.ok(centre.some((a) => a === 0), 'des lettres découpées au centre');
  assert.notDeepEqual(badgePng('Mareau-aux-Prés'), png, 'une image par commune');
});
