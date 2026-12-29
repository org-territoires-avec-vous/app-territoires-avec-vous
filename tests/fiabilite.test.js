// Fiabilité sans service externe (décision 0094) : adresse du client
// derrière un nombre de proxys, arrêt propre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { construireApp } from '../app.js';
import { creerArret } from '../lib/arret.js';

async function avecApp(trust, fn) {
  const avant = process.env.TRUST_PROXY;
  process.env.TRUST_PROXY = trust;
  const serveur = construireApp({ pool: {} }).listen(0);
  if (avant === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = avant;
  try { return await fn(serveur.address().port); } finally { serveur.closeAllConnections(); serveur.close(); }
}
const proxy = async (port, xff) => (await fetch(`http://127.0.0.1:${port}/sante/proxy`, { headers: { 'x-forwarded-for': xff } })).json();

test('nombre de proxys : l’adresse inventée par le client est ignorée', async () => {
  await avecApp('1', async (port) => {
    assert.deepEqual(await proxy(port, '203.0.113.9'), { ip: '203.0.113.9', sauts: 1 });
    assert.equal((await proxy(port, '10.6.6.6, 203.0.113.9')).ip, '203.0.113.9');
  });
  await avecApp('2', async (port) => {
    assert.equal((await proxy(port, '10.6.6.6, 203.0.113.9, 192.0.2.1')).ip, '203.0.113.9');
  });
});

test('arrêt propre : la requête en cours se termine, puis la base est rendue', async () => {
  let ferme = false; let taches = false; let repondre;
  const recue = new Promise((ok) => { repondre = ok; });
  const serveur = createServer((_req, res) => repondre(res)).listen(0);
  await new Promise((ok) => { serveur.once('listening', ok); });
  const enCours = new Promise((ok, ko) => {
    request({ port: serveur.address().port, agent: false }, (r) => { r.resume(); r.on('end', () => ok(r.statusCode)); }).on('error', ko).end();
  });
  const res = await recue;
  const fin = creerArret({ serveur, pool: { fermer: async () => { ferme = true; } }, arreterTaches: () => { taches = true; } })('SIGTERM');
  assert.equal(taches, true);
  assert.equal(ferme, false, 'la base reste ouverte tant qu’une requête court');
  res.end('ok');
  assert.equal(await enCours, 200);
  assert.equal(await fin, true);
  assert.equal(ferme, true);
});

test('arrêt : une requête qui ne finit pas ne le bloque pas', async () => {
  const serveur = createServer(() => {}).listen(0);
  await new Promise((ok) => { serveur.once('listening', ok); });
  const r = request({ port: serveur.address().port, agent: false }).on('error', () => {});
  const recue = new Promise((ok) => { serveur.once('request', ok); });
  r.end();
  await recue;
  assert.equal(await creerArret({ serveur, pool: { fermer: async () => {} }, delaiMs: 100 })('SIGTERM'), false);
});
