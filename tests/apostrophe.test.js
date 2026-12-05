import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifierHtml, verifierJson, verifierDepot } from '../scripts/check-apostrophe.js';

const DROITE = String.fromCharCode(39); // écrite ainsi pour ne pas peupler le dépôt d’apostrophes droites

test('JSON : une valeur avec apostrophe droite est refusée, la typographique acceptée', () => {
  assert.equal(verifierJson(JSON.stringify({ a: { b: `l${DROITE}école` } })).length, 1);
  assert.equal(verifierJson(JSON.stringify({ a: ['l’école'] })).length, 0);
  assert.equal(verifierJson(JSON.stringify({ a: 'l&apos;école' })).length, 1);
});

test('JSON : les clés ne sont pas des libellés', () => {
  assert.equal(verifierJson(JSON.stringify({ [`cl${DROITE}e`]: 'ok' })).length, 0);
});

test('HTML : texte et attributs lus refusés, avec numéro de ligne', () => {
  const html = `<p>ok</p>\n<p>l${DROITE}école</p>\n<img alt="aujourd${DROITE}hui" src="a.png">`;
  const e = verifierHtml(html);
  assert.deepEqual(e.map((x) => [x.ligne, x.contexte]), [[2, 'texte'], [3, 'attribut alt']]);
});

test('HTML : délimiteurs, scripts, styles, commentaires et attributs techniques ignorés', () => {
  const q = DROITE;
  const html = `<a href=${q}/x${q} title=${q}Accueil${q} data-x="${q}">Retour à l’accueil</a>`
    + `<script>const a = ${q}x${q};</script><style>a{font-family:${q}N${q}}</style><!-- c${q}est -->`;
  assert.deepEqual(verifierHtml(html), []);
});

test('HTML : les formes encodées sont refusées', () => {
  assert.equal(verifierHtml('<p>l&#39;eau, l&#x27;air</p>').length, 2);
});

test('dépôt : ne contrôle que i18n/ et gabarits/', () => {
  const racine = mkdtempSync(join(tmpdir(), 'apos-'));
  mkdirSync(join(racine, 'i18n'));
  mkdirSync(join(racine, 'gabarits'));
  writeFileSync(join(racine, 'i18n', 'fr.json'), JSON.stringify({ a: `l${DROITE}a` }));
  writeFileSync(join(racine, 'gabarits', 'page.html'), `<h1>c${DROITE}est</h1>`);
  writeFileSync(join(racine, 'code.js'), `const a = ${DROITE}x${DROITE};`);
  const { fichiers, erreurs } = verifierDepot(racine);
  assert.equal(fichiers, 2);
  assert.deepEqual(erreurs.map((e) => e.fichier).sort(), ['gabarits/page.html', 'i18n/fr.json']);
});

test('le dépôt lui-même passe le contrôle', () => {
  const { fichiers, erreurs } = verifierDepot(process.cwd());
  assert.ok(fichiers >= 1, 'au moins un fichier de libellés doit être contrôlé');
  assert.deepEqual(erreurs, []);
});
