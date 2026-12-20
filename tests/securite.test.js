// En-têtes de sécurité (décision 0078) : posés sur toute réponse, sans service externe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { construireApp } from '../app.js';
import { empreintesScripts, politiqueContenu } from '../lib/securite.js';

async function entetes(chemin, en_tetes = {}) {
  const serveur = construireApp().listen(0);
  try {
    const r = await fetch(`http://127.0.0.1:${serveur.address().port}${chemin}`, { headers: en_tetes });
    return r.headers;
  } finally {
    serveur.close();
  }
}

const directive = (csp, nom) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${nom} `)) ?? '';

test('toute réponse porte la CSP et les en-têtes de base, même une 404', async () => {
  for (const chemin of ['/sante', '/nulle-part']) {
    const h = await entetes(chemin);
    const csp = h.get('content-security-policy');
    assert.ok(csp, `${chemin} : CSP`);
    assert.equal(h.get('x-content-type-options'), 'nosniff');
    assert.equal(h.get('x-frame-options'), 'DENY');
    assert.equal(h.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.match(h.get('permissions-policy'), /geolocation=\(self\)/);
    assert.match(directive(csp, 'frame-ancestors'), /'none'/);
    assert.match(directive(csp, 'object-src'), /'none'/);
  }
});

test('scripts : jamais unsafe-inline ni unsafe-eval', () => {
  const csp = politiqueContenu();
  assert.doesNotMatch(directive(csp, 'script-src'), /unsafe-inline|unsafe-eval|\*/);
  assert.doesNotMatch(directive(csp, 'default-src'), /\*/);
});

test('chaque script en ligne des gabarits est admis par son empreinte ; un script de données ne compte pas', () => {
  const csp = politiqueContenu();
  for (const g of ['coquille.html', 'information.html', 'page.html']) {
    const html = readFileSync(new URL(`../gabarits/${g}`, import.meta.url), 'utf8');
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const h = createHash('sha256').update(m[1], 'utf8').digest('base64');
      assert.ok(directive(csp, 'script-src').includes(`'sha256-${h}'`), `${g} : script en ligne admis`);
    }
  }
  assert.deepEqual(empreintesScripts('<script type="application/json">{"a":1}</script><script src="x.js"></script>'), []);
  assert.equal(empreintesScripts('<script>a()</script><script type="module">b()</script>').length, 2);
});

test('S3 : son origine est admise pour les images, les médias et l’envoi ; rien sans S3', () => {
  const avec = politiqueContenu({ env: { S3_ENDPOINT: 'https://s3.fr-par.scw.cloud' } });
  for (const d of ['img-src', 'media-src', 'connect-src']) assert.ok(directive(avec, d).includes('https://s3.fr-par.scw.cloud'), d);
  const sans = politiqueContenu({ env: {} });
  assert.doesNotMatch(sans, /scw/);
});

test('HSTS seulement sur une requête reçue en HTTPS', async () => {
  assert.equal((await entetes('/sante')).get('strict-transport-security'), null);
  // Le proxy local (adresse de bouclage, de confiance par défaut) annonce HTTPS.
  assert.equal((await entetes('/sante', { 'X-Forwarded-Proto': 'https' })).get('strict-transport-security'), 'max-age=31536000');
});

test('stockage injecté : son origine, lue sur le stockage, l’emporte sur la variable', () => {
  const csp = politiqueContenu({ env: { S3_ENDPOINT: 'https://ailleurs.test' }, stockage: { urlPublique: (o) => `https://s3.essai.test/b/${o}` } });
  assert.ok(directive(csp, 'img-src').includes('https://s3.essai.test'));
  assert.doesNotMatch(csp, /ailleurs/);
  assert.doesNotMatch(politiqueContenu({ env: { S3_ENDPOINT: 'https://ailleurs.test' }, stockage: null }), /ailleurs/);
});
