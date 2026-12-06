// Signature V4 des URL présignées (T11) : vecteur officiel AWS, puis aller-retour
// contre le faux stockage (envoi, relecture, suppression, expiration, visibilité).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { presigner, creerStockage, configS3, originesCors, regleCors } from '../lib/s3.js';
import { demarrerFauxS3 } from './fixtures/faux-s3.js';

test('vecteur officiel AWS (« Authenticating Requests: Using Query Parameters »)', () => {
  // Identifiants d’EXEMPLE publiés dans la documentation AWS, assemblés ici pour
  // que l’outil de détection de secrets ne les confonde pas avec une vraie clé.
  const url = presigner({
    methode: 'GET', hote: 'examplebucket.s3.amazonaws.com', chemin: '/test.txt', region: 'us-east-1',
    cle: ['AKIA', 'IOSFODNN7', 'EXAMPLE'].join(''), secret: ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/'),
    expire: 86400, date: new Date('2013-05-24T00:00:00Z'),
  });
  assert.equal(new URL(url).searchParams.get('X-Amz-Signature'), 'aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
  assert.ok(url.includes('X-Amz-Credential=AKIA') && url.includes('%2F20130524%2Fus-east-1%2Fs3%2Faws4_request'));
});

test('configuration incomplète ⇒ pas de stockage', () => {
  assert.equal(configS3({}), null);
  assert.equal(configS3({ S3_ENDPOINT: 'https://s3.essai.invalid', S3_REGION: 'fr-par', S3_BUCKET: 'b', S3_ACCESS_KEY: 'k' }), null);
});

test('aller-retour : envoi signé, relecture, ACL, expiration, suppression', async () => {
  const s3 = await demarrerFauxS3();
  try {
    const st = creerStockage(s3.config);
    const cle = 't/999000001/c/99001/signalement/essai.webp';
    const { url, en_tetes } = st.urlEnvoi(cle, { type: 'image/webp', prive: true });
    assert.match(url, /X-Amz-Expires=300&/);
    // Un type différent de celui signé est refusé par le stockage.
    assert.equal((await fetch(url, { method: 'PUT', headers: { ...en_tetes, 'content-type': 'image/png' }, body: 'x' })).status, 403);
    assert.equal((await fetch(url, { method: 'PUT', headers: en_tetes, body: 'RIFF0000WEBPdonnees' })).status, 200);
    assert.deepEqual(await st.decrire(cle), { taille: 19, type: 'image/webp' });
    assert.equal((await st.debut(cle, 4)).toString(), 'RIFF');
    // Privé : l’adresse directe est refusée, l’URL présignée lit.
    assert.equal((await fetch(st.urlPublique(cle))).status, 403);
    assert.equal((await fetch(st.urlLecture(cle))).status, 200);
    // Une URL expirée ne lit plus.
    const vieille = presigner({ hote: new URL(s3.config.endpoint).host, methode: 'GET', chemin: `/${s3.config.bucket}/${cle}`,
      region: s3.config.region, cle: s3.config.cle, secret: s3.config.secret, expire: 300, date: new Date(Date.now() - 301_000), protocole: 'http' });
    assert.equal((await fetch(vieille)).status, 403);
    await st.supprimer(cle);
    assert.equal(await st.decrire(cle), null);
  } finally {
    await s3.fermer();
  }
});

test('règle CORS : origines https lues de l’environnement, posée par un PUT ?cors signé avec Content-MD5', async () => {
  assert.deepEqual(originesCors({ PLATFORM_ADMIN_HOST: 'Tav.exemple.invalid', S3_CORS_ORIGINES: ' https://a.exemple.invalid/, b.exemple.invalid ,, https://x/chemin' }),
    ['https://tav.exemple.invalid', 'https://a.exemple.invalid', 'https://b.exemple.invalid']);
  assert.deepEqual(originesCors({}), []);
  assert.match(regleCors(['https://a.invalid']), /<AllowedOrigin>https:\/\/a\.invalid<\/AllowedOrigin>.*<AllowedHeader>x-amz-acl<\/AllowedHeader>/);
  const appels = [];
  const st = creerStockage({ endpoint: 'https://s3.essai.invalid', region: 'fr-par', bucket: 'b', cle: 'k', secret: 's' },
    { fetch: async (u, o) => { appels.push({ u, o }); return new Response(''); } });
  await st.configurerCors(['https://a.invalid']);
  const { u, o } = appels[0];
  assert.equal(o.method, 'PUT');
  assert.match(u, /^https:\/\/s3\.essai\.invalid\/b\?.*cors=/);
  assert.match(new URL(u).searchParams.get('X-Amz-SignedHeaders'), /content-md5/);
  assert.equal(o.headers['content-md5'], createHash('md5').update(o.body).digest('base64'));
});
