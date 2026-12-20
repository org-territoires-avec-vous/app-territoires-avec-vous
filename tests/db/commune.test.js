// Résolution par l’adresse, coquille, manifest, point « ask » du proxy TLS (T05).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { appeler } from './http.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(4001); const A = uid(4011); const B = uid(4012); const C = uid(4013);
const PARTAGE = 'partage.essai.invalid';
const PROPRE = 'app.commune-a.essai.invalid';

let pool; let serveur; let port;

async function nettoyer(c) {
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM commune_identite WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000401', 'Adresses', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $4, '99401', 'Commune A', 'commune-a', true, 'active'),
                     ($2, $4, '99402', 'Commune B', 'commune-b', true, 'en_arrivee'),
                     ($3, $4, '99403', 'Commune C', 'commune-c', true, 'importee') ON CONFLICT (id) DO NOTHING`, [A, B, C, T]);
    await c.query(`INSERT INTO palette_couleur (code, libelle, jetons) VALUES ('essai-t05', 'Essai', '{"principale":"#0b5d1e","fond":"#ffffff"}')
                   ON CONFLICT (code) DO NOTHING`);
    await c.query(`INSERT INTO commune_identite (commune_id, territoire_id, nom_app, nom_court, palette)
                   VALUES ($1, $2, 'A <Avec> Toi', 'A Avec Toi', 'essai-t05')`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/commune-a/', $3, $4, 'provisoire'), ($1, '/commune-b/', $3, $5, 'provisoire'),
                     ($1, '/commune-c/', $3, $6, 'provisoire'), ($2, '/', $3, $4, 'propre')`, [PARTAGE, PROPRE, T, A, B, C]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (!url) return;
  serveur.closeAllConnections();
  serveur.close();
  await pool.fermer();
  await enSuperAdmin(url, nettoyer);
});

const get = (hote, chemin) => appeler(port, { hote, chemin });

test('Host inconnu ou chemin inconnu : 404 sans donnée', opts, async () => {
  for (const [hote, chemin] of [['inconnu.essai.invalid', '/'], [PARTAGE, '/'], [PARTAGE, '/inconnue/'],
    [PARTAGE, '/commune-a/inconnu'], [PROPRE, '/manifest.json']]) {
    const r = await get(hote, chemin);
    assert.equal(r.status, 404, `${hote}${chemin}`);
    assert.equal(r.corps, 'Cette adresse n’est rattachée à aucune commune.', `${hote}${chemin} : message générique seul`);
  }
});

test('commune importée (jamais activée) : 404', opts, async () => {
  assert.equal((await get(PARTAGE, '/commune-c/')).status, 404);
  assert.equal((await get(PARTAGE, '/commune-c/manifest.webmanifest')).status, 404);
});

test('la commune est reconnue par son domaine propre comme par son chemin', opts, async () => {
  const propre = await get(PROPRE, '/');
  const chemin = await get(PARTAGE, '/commune-a/');
  for (const r of [propre, chemin]) {
    assert.equal(r.status, 200);
    assert.match(r.corps, /<h1>A &lt;Avec&gt; Toi<\/h1>/, 'nom échappé');
    // Barre du téléphone : bleu du thème par défaut, couleur de la commune en réserve (décision 0079).
    assert.match(r.corps, /<meta name="theme-color" content="#1f5c99" data-commune="#0b5d1e">/);
  }
  assert.match(propre.corps, /href="\/manifest\.webmanifest"/);
  assert.match(chemin.corps, /href="\/commune-a\/manifest\.webmanifest"/);
  const b = await get(PARTAGE, '/commune-b/');
  assert.match(b.corps, /<h1>Commune B Avec Toi<\/h1>/);
  assert.match(b.corps, /<meta name="theme-color" content="#1f5c99">/, 'pas de couleur de commune inventée');
});

test('« /commune-a » sans barre finale : redirection vers l’adresse de la commune', opts, async () => {
  const r = await get(PARTAGE, '/commune-a');
  assert.equal(r.status, 301);
  assert.equal(r.headers.location, '/commune-a/');
});

test('le manifest porte le nom, l’icône, la couleur ; sa portée est l’adresse', opts, async () => {
  const a = JSON.parse((await get(PARTAGE, '/commune-a/manifest.webmanifest')).corps);
  assert.deepEqual({ id: a.id, scope: a.scope, start_url: a.start_url, name: a.name, short_name: a.short_name, theme_color: a.theme_color },
    { id: '/commune-a/', scope: '/commune-a/', start_url: '/commune-a/', name: 'A <Avec> Toi', short_name: 'A Avec Toi', theme_color: '#1f5c99' });
  assert.equal(a.icons[0].src, '/commune-a/icone.png');
  assert.equal((await get(PARTAGE, '/commune-a/icone.png')).status, 200);
  assert.equal((await get(PARTAGE, '/commune-a/icone.svg')).status, 200);
  assert.equal((await get(PARTAGE, '/commune-a/badge.png')).status, 200, 'petite icône de notification de la commune');
  assert.equal((await get(PARTAGE, '/inconnue/badge.png')).status, 404);
  const p = JSON.parse((await get(PROPRE, '/manifest.webmanifest')).corps);
  assert.equal(p.scope, '/');
  const b = JSON.parse((await get(PARTAGE, '/commune-b/manifest.webmanifest')).corps);
  assert.equal(b.name, 'Commune B Avec Toi');
  assert.equal(b.theme_color, '#1f5c99', 'bleu du thème par défaut, quelle que soit la palette');
  assert.notEqual(a.id, b.id, 'deux applications distinctes sur la même adresse');
});

test('service worker servi dans la portée de la commune, sans cache', opts, async () => {
  const r = await get(PARTAGE, '/commune-a/sw.js');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /javascript/);
  assert.equal(r.headers['cache-control'], 'no-cache');
});

test('proxy TLS : 200 pour un domaine en base, 404 sinon', opts, async () => {
  const ask = (d) => get('localhost', `/tls/autorise?domain=${encodeURIComponent(d)}`).then((r) => r.status);
  assert.equal(await ask(PROPRE), 200);
  assert.equal(await ask(PROPRE.toUpperCase()), 200);
  assert.equal(await ask(PARTAGE), 200);
  assert.equal(await ask('inconnu.essai.invalid'), 404);
  assert.equal(await ask(''), 404);
  assert.equal(await ask('pas un domaine'), 404);
});
