import { test } from 'node:test';
import assert from 'node:assert/strict';
import { construireApp } from '../app.js';

test('GET /sante répond sans service externe', async () => {
  const serveur = construireApp().listen(0);
  try {
    const { port } = serveur.address();
    const r = await fetch(`http://127.0.0.1:${port}/sante`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal(r.headers.get('x-powered-by'), null);
  } finally {
    serveur.close();
  }
});
