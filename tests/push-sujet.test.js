// Sujet VAPID (recette du 19 décembre 2026) : une adresse seule faisait refuser
// tous les envois par le service push ; elle est complétée en mailto:.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sujetVapid } from '../lib/push.js';

test('sujet VAPID : adresse seule complétée, URL gardée telle quelle', () => {
  assert.equal(sujetVapid('contact@exemple.invalid'), 'mailto:contact@exemple.invalid');
  assert.equal(sujetVapid('  contact@exemple.invalid '), 'mailto:contact@exemple.invalid');
  assert.equal(sujetVapid('mailto:contact@exemple.invalid'), 'mailto:contact@exemple.invalid');
  assert.equal(sujetVapid('https://exemple.invalid/contact'), 'https://exemple.invalid/contact');
  assert.equal(sujetVapid(''), '');
  assert.equal(sujetVapid(undefined), '');
});
