// Identité de la commune (T09, BF-20) : couleur prise dans la palette fermée
// (aucune saisie libre), logo, photo et nom servis dans la PWA et le manifest,
// lus à chaque requête (sans redéploiement).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { urlBase, poserContexte, essai } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { appeler } from './http.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { creerStockage } from '../../lib/s3.js';
import { PALETTE } from '../../lib/palette.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(9601); const A = uid(9611); const B = uid(9612); const U = uid(9641);
const LOGO = uid(9651); const PHOTO = uid(9652); const PRIVE = uid(9653); const LOGO_B = uid(9654);
const HOTE = 'identite.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
};
const stockage = creerStockage({ endpoint: 'https://s3.essai.invalid', region: 'fr-par', bucket: 'b', cle: 'k', secret: 's' });

let pool; let serveur; let port;

async function nettoyer(c) {
  await c.query('DELETE FROM commune_identite WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM media WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000961', 'Identité', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99961', 'Identité A', 'identite-a', true, 'active'), ($2, $3, '99962', 'Identité B', 'identite-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ($1, '/identite-a/', $2, $3, 'provisoire')`, [HOTE, T, A]);
    await c.query(`INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive, texte_alt) VALUES
                     ($1, $5, $6, 't/999000961/c/99961/identite/logo.png', 'image/png', 10, false, null),
                     ($2, $5, $6, 't/999000961/c/99961/identite/photo.webp', 'image/webp', 10, false, 'Le lavoir au printemps'),
                     ($3, $5, $6, 't/999000961/c/99961/signalement/prive.webp', 'image/webp', 10, true, null),
                     ($4, $5, $7, 't/999000961/c/99962/identite/logo.png', 'image/png', 10, false, null)`,
    [LOGO, PHOTO, PRIVE, LOGO_B, T, A, B]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, stockage, hotePlateforme: '127.0.0.1',
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    sourcesFiche: sourcesHorsLigne, envoyerMail: async () => {},
  }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

const mettre = (qui, corps) => fetch(`http://127.0.0.1:${port}/api/admin/identite`, {
  method: 'PUT', headers: { 'x-essai': qui, 'content-type': 'application/json' }, body: JSON.stringify(corps),
});
const VALIDE = { nom_app: 'Identité A Avec Toi', nom_court: 'Identité A', palette: 'sarcelle', logo_media: LOGO, photo_media: PHOTO };

test('la palette en base est exactement celle de lib/palette.js', opts, async () => {
  const lignes = await enSuperAdmin(url, (c) => c.query(
    `SELECT code, libelle, jetons FROM palette_couleur WHERE code = ANY($1) ORDER BY code`, [PALETTE.map((p) => p.code)],
  ).then((r) => r.rows));
  assert.deepEqual(lignes, [...PALETTE].sort((a, b) => a.code.localeCompare(b.code)));
});

test('aucune saisie libre : une couleur hors palette est refusée (API et base)', opts, async () => {
  assert.equal((await mettre('A', { ...VALIDE, palette: '#ff0000' })).status, 400);
  assert.equal((await mettre('A', { ...VALIDE, palette: 'fuchsia' })).status, 400);
  assert.equal((await mettre('A', { ...VALIDE, palette: { principale: '#ff0000' } })).status, 400);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    await poserContexte(c, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U });
    await essai(c, () => c.query(
      `INSERT INTO commune_identite (commune_id, territoire_id, nom_app, nom_court, palette) VALUES ($1, $2, 'X', 'X', '#ff0000')`, [A, T],
    ).then(() => assert.fail('accepté'), (e) => assert.equal(e.code, '23503')));
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    await c.end();
  }
});

test('logo et photo : images publiques de la commune seulement', opts, async () => {
  assert.equal((await mettre('A', { ...VALIDE, photo_media: PRIVE })).status, 400, 'photo privée');
  assert.equal((await mettre('A', { ...VALIDE, logo_media: LOGO_B })).status, 400, 'logo d’une autre commune');
  assert.equal((await mettre('A', { ...VALIDE, nom_court: 'Beaucoup trop long' })).status, 400);
  assert.equal((await mettre('A', VALIDE)).status, 200);
});

test('nom, logo, photo et couleurs dans la PWA et le manifest, sans redéploiement', opts, async () => {
  assert.equal((await mettre('A', VALIDE)).status, 200);
  const page = await appeler(port, { hote: HOTE, chemin: '/identite-a/' });
  assert.match(page.corps, /<title>Identité A Avec Toi<\/title>/);
  assert.ok(page.corps.includes('src="https://s3.essai.invalid/b/t/999000961/c/99961/identite/logo.png" alt=""'));
  // Photo : fond du bandeau de la version bureau (décision 0074), décorative.
  assert.ok(page.corps.includes('<div class="d-hero-bg" aria-hidden="true"><img src="https://s3.essai.invalid/b/t/999000961/c/99961/identite/photo.webp" alt=""></div>'));
  assert.ok(page.corps.includes('<div class="d-hero">'));
  assert.ok(page.corps.includes('--principale: #0f766e;'));
  assert.ok(!page.corps.includes('prefers-color-scheme'), 'thème sombre seulement sur choix, comme MAT');
  assert.ok(page.corps.includes(':root[data-theme="sombre"] { --principale: #5eead4;'), 'thème sombre choisi par l’habitant');

  const m = JSON.parse((await appeler(port, { hote: HOTE, chemin: '/identite-a/manifest.webmanifest' })).corps);
  assert.equal(m.name, 'Identité A Avec Toi');
  assert.equal(m.short_name, 'Identité A');
  assert.equal(m.theme_color, '#1f5c99', 'barre du téléphone : thème bleu par défaut (décision 0079)');
  assert.ok(page.corps.includes('<meta name="theme-color" content="#1f5c99" data-commune="#0f766e">'), 'couleur de la commune en réserve');
  assert.deepEqual(m.icons[0], { src: '/identite-a/icone.png', sizes: '512x512', type: 'image/png', purpose: 'any' }, 'PNG d’abord (iPhone, Android)');
  assert.deepEqual(m.icons[1], { src: '/identite-a/logo', type: 'image/png', purpose: 'any' }, 'logo sans icône : proposé en plus');
  const generique = await appeler(port, { hote: HOTE, chemin: '/identite-a/icone.png' });
  assert.equal(generique.status, 200, 'sans icône de la commune : l’icône générique');
  assert.match(generique.headers['content-type'], /image\/png/);
  assert.ok(page.corps.includes('<link rel="apple-touch-icon" href="/identite-a/icone.png">'));
  const logo = await appeler(port, { hote: HOTE, chemin: '/identite-a/logo' });
  assert.equal(logo.status, 302);
  assert.equal(logo.headers.location, 'https://s3.essai.invalid/b/t/999000961/c/99961/identite/logo.png');

  // Changement d’identité : visible à la requête suivante.
  assert.equal((await mettre('A', { ...VALIDE, nom_app: 'Nouveau nom', palette: 'bordeaux', logo_media: null })).status, 200);
  const m2 = JSON.parse((await appeler(port, { hote: HOTE, chemin: '/identite-a/manifest.webmanifest' })).corps);
  assert.equal(m2.name, 'Nouveau nom');
  assert.equal(m2.theme_color, '#1f5c99');
  assert.deepEqual(m2.icons.map((i) => i.src), ['/identite-a/icone.png', '/identite-a/icone.svg'], 'plus de logo : les icônes de la plateforme seules');
  assert.equal((await appeler(port, { hote: HOTE, chemin: '/identite-a/logo' })).status, 404);
  // Photo retirée : le bandeau du bureau prend la couleur de la commune, aucune image inventée.
  assert.equal((await mettre('A', { ...VALIDE, nom_app: 'Nouveau nom', palette: 'bordeaux', logo_media: null, photo_media: null })).status, 200);
  const sansPhoto = (await appeler(port, { hote: HOTE, chemin: '/identite-a/' })).corps;
  assert.ok(sansPhoto.includes('class="d-hero d-hero-sans-photo"'));
  assert.ok(!sansPhoto.includes('class="d-hero-bg"'));
});

test('cloisonnement : l’admin de B ne touche que l’identité de B', opts, async () => {
  assert.equal((await mettre('B', { ...VALIDE, logo_media: LOGO_B, photo_media: null })).status, 200);
  const r = await (await fetch(`http://127.0.0.1:${port}/api/admin/identite`, { headers: { 'x-essai': 'A' } })).json();
  assert.equal(r.identite.nom_app, 'Nouveau nom', 'A inchangée');
  assert.equal(r.palettes.length >= PALETTE.length, true);
});

test('icône d’installation (décision 0048) : un PNG de la commune, servi au manifest et à l’iPhone', opts, async () => {
  assert.equal((await mettre('A', { ...VALIDE, icone_media: PHOTO })).status, 400, 'pas un PNG');
  assert.equal((await mettre('A', { ...VALIDE, icone_media: LOGO_B })).status, 400, 'PNG d’une autre commune');
  assert.equal((await mettre('A', { ...VALIDE, icone_media: LOGO })).status, 200);
  const m = JSON.parse((await appeler(port, { hote: HOTE, chemin: '/identite-a/manifest.webmanifest' })).corps);
  assert.deepEqual(m.icons.map((i) => `${i.src} ${i.purpose}`), ['/identite-a/icone.png any', '/identite-a/icone.png maskable', '/identite-a/icone.svg any']);
  const r = await appeler(port, { hote: HOTE, chemin: '/identite-a/icone.png' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, 'https://s3.essai.invalid/b/t/999000961/c/99961/identite/logo.png');
  assert.equal((await mettre('A', { ...VALIDE, icone_media: null })).status, 200);
});
