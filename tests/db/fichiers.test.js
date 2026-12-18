// Fichiers (T11) : envoi présigné, clé rangée par commune, refus et suppression
// d’un fichier trop lourd ou d’un type refusé, photo de signalement privée.
// Stockage : faux S3 local (aucun service externe).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { creerStockage } from '../../lib/s3.js';
import { demarrerFauxS3 } from '../fixtures/faux-s3.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(9501); const A = uid(9511); const B = uid(9512);
const U = uid(9541);
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
  CC: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
};
const PREFIXE_A = 't/999000951/c/99951/';

const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(100, 1)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom'), Buffer.alloc(200, 3)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 2)]);

let pool; let s3; let base;
const serveurs = [];

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    for (const t of ['publication', 'tuile', 'media']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000951', 'Fichiers', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive) VALUES
                     ($1, $3, '99951', 'Fichiers A', 'fichiers-a', true), ($2, $3, '99952', 'Fichiers B', 'fichiers-b', true)
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'fichiers@essai.invalid', 'Admin fichiers') ON CONFLICT (id) DO NOTHING`, [U]);
  });
  s3 = await demarrerFauxS3();
  pool = creerPool(url);
  const s = construireApp({
    pool,
    hotePlateforme: '127.0.0.1',
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    stockage: creerStockage(s3.config),
    sourcesFiche: sourcesHorsLigne,
    envoyerMail: async () => {},
    recupererEpci: async () => { throw new Error('hors ligne'); },
  }).listen(0);
  serveurs.push(s);
  base = `http://127.0.0.1:${s.address().port}`;
});

after(async () => {
  if (opts.skip) return;
  for (const s of serveurs) { s.closeAllConnections(); s.close(); }
  await pool?.fermer();
  await s3?.fermer();
  await enSuperAdmin(url, async (c) => {
    for (const t of ['publication', 'tuile', 'media']) await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
  });
});

const api = async (qui, chemin, corps = null) => {
  const r = await fetch(base + chemin, {
    method: corps ? 'POST' : 'GET',
    headers: { 'x-essai': qui, ...(corps ? { 'content-type': 'application/json' } : {}) },
    body: corps ? JSON.stringify(corps) : undefined,
  });
  return { status: r.status, corps: await r.json() };
};

// Demande, envoi direct au stockage (comme le navigateur), confirmation.
async function envoyer(qui, { usage, type, octets, declare = octets.length }) {
  const d = await api(qui, '/api/admin/fichiers/envoi', { usage, type, taille: declare });
  assert.equal(d.status, 200, JSON.stringify(d.corps));
  const put = await fetch(d.corps.url, { method: 'PUT', headers: d.corps.en_tetes, body: octets });
  assert.equal(put.status, 200);
  return { cle: d.corps.cle, confirme: await api(qui, '/api/admin/fichiers/confirmer', { cle: d.corps.cle, texte_alt: 'Essai' }) };
}

test('envoi présigné de 5 minutes, clé rangée sous t/{siren}/c/{insee}/', opts, async () => {
  const d = await api('A', '/api/admin/fichiers/envoi', { usage: 'publication', type: 'image/webp', taille: 1000 });
  assert.equal(d.status, 200);
  assert.match(d.corps.cle, new RegExp(`^${PREFIXE_A}publication/[0-9a-f-]{36}\\.webp$`));
  const u = new URL(d.corps.url);
  assert.equal(u.searchParams.get('X-Amz-Expires'), '300');
  assert.equal(d.corps.en_tetes['content-type'], 'image/webp');
  assert.equal(d.corps.expire_dans, 300);
});

test('demande refusée : type, usage, taille', opts, async () => {
  assert.equal((await api('A', '/api/admin/fichiers/envoi', { usage: 'publication', type: 'image/gif', taille: 10 })).status, 415);
  assert.equal((await api('A', '/api/admin/fichiers/envoi', { usage: 'signalement', type: 'application/pdf', taille: 10 })).status, 415);
  assert.equal((await api('A', '/api/admin/fichiers/envoi', { usage: 'autre', type: 'image/webp', taille: 10 })).status, 400);
  assert.equal((await api('A', '/api/admin/fichiers/envoi', { usage: 'publication', type: 'image/webp', taille: 3 * 1024 * 1024 })).status, 413);
  assert.equal((await api('A', '/api/admin/fichiers/envoi', { usage: 'publication', type: 'image/webp' })).status, 400);
});

test('fichier accepté : relu puis enregistré comme média', opts, async () => {
  const { cle, confirme } = await envoyer('A', { usage: 'publication', type: 'image/webp', octets: WEBP });
  assert.equal(confirme.status, 201);
  assert.equal(confirme.corps.taille, WEBP.length);
  const m = await enSuperAdmin(url, (c) => c.query('SELECT commune_id, prive, type_mime FROM media WHERE cle_objet = $1', [cle]).then((r) => r.rows[0]));
  assert.deepEqual(m, { commune_id: A, prive: false, type_mime: 'image/webp' });
  assert.equal((await api('A', '/api/admin/fichiers/confirmer', { cle })).status, 409, 'pas deux fois');
});

test('plus lourd que le maximum (taille mentie à la demande) : supprimé et refusé', opts, async () => {
  const gros = Buffer.concat([WEBP, Buffer.alloc(2 * 1024 * 1024)]);
  const { cle, confirme } = await envoyer('A', { usage: 'publication', type: 'image/webp', octets: gros, declare: 1000 });
  assert.equal(confirme.status, 413);
  assert.ok(!s3.objets.has(cle), 'objet supprimé du stockage');
  assert.equal(await enSuperAdmin(url, (c) => c.query('SELECT 1 FROM media WHERE cle_objet = $1', [cle]).then((r) => r.rowCount)), 0);
});

test('contenu qui ne correspond pas au type déclaré : supprimé et refusé', opts, async () => {
  const { cle, confirme } = await envoyer('A', { usage: 'publication', type: 'image/webp', octets: PNG });
  assert.equal(confirme.status, 415);
  assert.ok(!s3.objets.has(cle));
});

test('photo de signalement : privée, lisible par URL présignée seulement', opts, async () => {
  const { cle, confirme } = await envoyer('A', { usage: 'signalement', type: 'image/png', octets: PNG });
  assert.equal(confirme.status, 201);
  assert.equal(confirme.corps.prive, true);
  const st = creerStockage(s3.config);
  assert.equal((await fetch(st.urlPublique(cle))).status, 403, 'adresse directe refusée');
  const { corps } = await api('A', `/api/admin/fichiers/${confirme.corps.id}/url`);
  assert.equal(corps.prive, true);
  assert.equal(new URL(corps.url).searchParams.get('X-Amz-Expires'), '300');
  const lu = await fetch(corps.url);
  assert.equal(lu.status, 200);
  assert.deepEqual(Buffer.from(await lu.arrayBuffer()), PNG);
});

test('photo publiée : adresse publique, lisible sans signature', opts, async () => {
  const { confirme } = await envoyer('A', { usage: 'publication', type: 'image/png', octets: PNG });
  const { corps } = await api('A', `/api/admin/fichiers/${confirme.corps.id}/url`);
  assert.equal(corps.prive, false);
  assert.ok(!corps.url.includes('X-Amz-Signature'));
  assert.equal((await fetch(corps.url)).status, 200);
});

test('cloisonnement : B ne confirme pas une clé de A, ne lit pas un média de A', opts, async () => {
  const d = await api('A', '/api/admin/fichiers/envoi', { usage: 'publication', type: 'image/webp', taille: WEBP.length });
  await fetch(d.corps.url, { method: 'PUT', headers: d.corps.en_tetes, body: WEBP });
  assert.equal((await api('B', '/api/admin/fichiers/confirmer', { cle: d.corps.cle })).status, 404);
  assert.ok(s3.objets.has(d.corps.cle), 'la clé de A reste intacte');
  const { confirme } = await envoyer('A', { usage: 'signalement', type: 'image/png', octets: PNG });
  assert.equal((await api('B', `/api/admin/fichiers/${confirme.corps.id}/url`)).status, 404);
  // Clé hors format (traversée, autre usage) : 404 sans toucher au stockage.
  assert.equal((await api('A', '/api/admin/fichiers/confirmer', { cle: `${PREFIXE_A}../../x.webp` })).status, 404);
});

test('sans stockage configuré : 503, jamais une URL inventée', opts, async () => {
  const s = construireApp({
    pool, hotePlateforme: '127.0.0.1', stockage: null,
    authentifier: async () => ADMINS.A, sourcesFiche: sourcesHorsLigne, envoyerMail: async () => {},
  }).listen(0);
  serveurs.push(s);
  const r = await fetch(`http://127.0.0.1:${s.address().port}/api/admin/fichiers/envoi`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usage: 'publication', type: 'image/webp', taille: 10 }),
  });
  assert.equal(r.status, 503);
});

// Décision 0041 : vidéo d’une actualité (MP4, engagement d’accessibilité exigé)
// et logo d’un lien externe (image publique de la commune, jamais d’une autre).
const envoyerJson = (qui, methode, chemin, corps) => fetch(base + chemin, {
  method: methode, headers: { 'x-essai': qui, 'content-type': 'application/json' }, body: JSON.stringify(corps),
}).then(async (r) => ({ status: r.status, corps: await r.json() }));

test('vidéo MP4 : acceptée seulement si c’en est une, publiée seulement avec l’engagement', opts, async () => {
  const faux = await envoyer('A', { usage: 'video', type: 'video/mp4', octets: PNG });
  assert.equal(faux.confirme.status, 415, 'contenu qui n’est pas un MP4');
  const { confirme } = await envoyer('A', { usage: 'video', type: 'video/mp4', octets: MP4 });
  assert.equal(confirme.status, 201);
  const video = confirme.corps.id;
  const pub = { titre: 'Fête', corps: 'En images.', video };
  assert.equal((await envoyerJson('A', 'POST', '/api/admin/publications', pub)).status, 400, 'sans engagement');
  assert.equal((await envoyerJson('A', 'POST', '/api/admin/publications', { ...pub, photos: [video], video: null })).status, 400, 'une vidéo n’est pas une photo');
  assert.equal((await envoyerJson('B', 'POST', '/api/admin/publications', { ...pub, video_accessible: true })).status, 400, 'vidéo d’une autre commune');
  const r = await envoyerJson('A', 'POST', '/api/admin/publications', { ...pub, video_accessible: true });
  assert.equal(r.status, 201);
  const ligne = await enSuperAdmin(url, (c) => c.query('SELECT video_media, video_accessible FROM publication WHERE id = $1', [r.corps.id]).then((x) => x.rows[0]));
  assert.deepEqual(ligne, { video_media: video, video_accessible: true });
  await assert.rejects(enSuperAdmin(url, (c) => c.query('UPDATE publication SET video_accessible = false WHERE id = $1', [r.corps.id])), /publication_video_engagement/);
});

// Complément du 18 décembre 2026 : l’intercommunalité met les mêmes médias
// qu’une commune dans ses actualités, rangés sous t/{siren}/territoire/.
async function envoyerCC({ usage, type, octets }) {
  const d = await api('CC', '/api/admin/territoire/fichiers/envoi', { usage, type, taille: octets.length });
  assert.equal(d.status, 200, JSON.stringify(d.corps));
  const put = await fetch(d.corps.url, { method: 'PUT', headers: d.corps.en_tetes, body: octets });
  assert.equal(put.status, 200);
  return { cle: d.corps.cle, confirme: await api('CC', '/api/admin/territoire/fichiers/confirmer', { cle: d.corps.cle, texte_alt: 'Essai' }) };
}

test('intercommunalité : photos et vidéo de ses actualités, comme une commune', opts, async () => {
  assert.equal((await api('CC', '/api/admin/territoire/fichiers/envoi', { usage: 'identite', type: 'image/png', taille: 10 })).status, 400, 'médias d’actualité seulement');
  assert.equal((await api('A', '/api/admin/territoire/fichiers/envoi', { usage: 'publication', type: 'image/webp', taille: 10 })).status, 403);
  const photo = await envoyerCC({ usage: 'publication', type: 'image/webp', octets: WEBP });
  assert.match(photo.cle, /^t\/999000951\/territoire\/publication\/[0-9a-f-]{36}\.webp$/);
  assert.equal(photo.confirme.status, 201);
  const m = await enSuperAdmin(url, (c) => c.query('SELECT territoire_id, commune_id, prive FROM media WHERE cle_objet = $1', [photo.cle]).then((r) => r.rows[0]));
  assert.deepEqual(m, { territoire_id: T, commune_id: null, prive: false });
  const faux = await envoyerCC({ usage: 'video', type: 'video/mp4', octets: PNG });
  assert.equal(faux.confirme.status, 415, 'contenu qui n’est pas un MP4');
  const video = (await envoyerCC({ usage: 'video', type: 'video/mp4', octets: MP4 })).confirme.corps.id;
  // Une clé de commune ne se confirme pas par la route de l’intercommunalité.
  const dA = await api('A', '/api/admin/fichiers/envoi', { usage: 'publication', type: 'image/webp', taille: WEBP.length });
  await fetch(dA.corps.url, { method: 'PUT', headers: dA.corps.en_tetes, body: WEBP });
  assert.equal((await api('CC', '/api/admin/territoire/fichiers/confirmer', { cle: dA.corps.cle })).status, 404);
  const photoA = (await api('A', '/api/admin/fichiers/confirmer', { cle: dA.corps.cle })).corps.id;

  const pub = { titre: 'Intercommunalité', corps: 'En images.', photos: [photo.confirme.corps.id], video };
  const poster = (corps) => envoyerJson('CC', 'POST', '/api/admin/territoire/publications', corps);
  assert.equal((await poster(pub)).status, 400, 'vidéo sans engagement');
  assert.equal((await poster({ ...pub, photos: [video], video: null })).status, 400, 'une vidéo n’est pas une photo');
  assert.equal((await poster({ ...pub, photos: [photoA], video: null })).status, 400, 'photo d’une commune');
  assert.equal((await poster({ ...pub, photos: Array(11).fill(photo.confirme.corps.id), video: null })).status, 400, '10 photos au plus');
  const r = await poster({ ...pub, video_accessible: true });
  assert.equal(r.status, 201, JSON.stringify(r.corps));
  const ligne = await enSuperAdmin(url, (c) => c.query('SELECT canal, photos, video_media, video_accessible FROM publication WHERE id = $1', [r.corps.id]).then((x) => x.rows[0]));
  assert.deepEqual(ligne, { canal: 'territoire', photos: [photo.confirme.corps.id], video_media: video, video_accessible: true });
  await assert.rejects(enSuperAdmin(url, (c) => c.query('UPDATE publication SET video_accessible = false WHERE id = $1', [r.corps.id])), /publication_video_engagement/);
});

test('lien externe : pictogramme de la liste, logo de la commune seulement', opts, async () => {
  const { confirme } = await envoyer('A', { usage: 'identite', type: 'image/png', octets: PNG });
  const logo = confirme.corps.id;
  const lien = (extra) => ({ tuiles: [{ module: 'actualites' }, { libelle: 'École', url: 'https://ecole.essai.invalid', ...extra }] });
  assert.equal((await envoyerJson('A', 'PUT', '/api/admin/accueil', lien({ icone: '💣' }))).status, 400, 'pictogramme hors liste');
  assert.equal((await envoyerJson('B', 'PUT', '/api/admin/accueil', lien({ image_media: logo }))).status, 400, 'logo d’une autre commune');
  const r = await envoyerJson('A', 'PUT', '/api/admin/accueil', lien({ image_media: logo }));
  assert.equal(r.status, 200, JSON.stringify(r.corps));
  assert.equal(r.corps.tuiles[1].image_media, logo);
  assert.equal((await envoyerJson('A', 'PUT', '/api/admin/accueil', lien({ icone: '🏫' }))).corps.tuiles[1].icone, '🏫');
  const g = await (await fetch(`${base}/api/admin/accueil`, { headers: { 'x-essai': 'A' } })).json();
  assert.ok(!g.modules.some((m) => ['meteo', 'dechets', 'participer'].includes(m.code)), 'déjà présents ailleurs sur l’accueil');
  assert.ok(g.icones_liens.includes('🏫'));
});
