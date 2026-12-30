// Accueil 3 × 3 (T12, BF-26, BF-16, BF-45) : grille par défaut identique dans
// deux communes, la mairie réordonne, masque et ajoute, l’habitant le voit au
// rechargement ; A ne touche pas la grille de B ; pages obligatoires servies.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { appeler } from './http.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(9801); const A = uid(9811); const B = uid(9812); const U = uid(9841);
const HOTE = 'accueil.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
};
// Rendu par rubriques (décision 0033) : l’ordre est celui des rubriques, puis celui de la grille.
const DEFAUT = ['MEL', 'Je viens d’emménager', 'Mon village', 'Services du territoire', 'Documents officiels', 'Objets trouvés', 'Actualités', 'Agenda', 'Marchés', 'Événements', 'Vos idées', 'Sondage citoyen',
  'Signalement', 'Contacter la mairie', 'Associations', 'Entreprises et services'];

let pool; let serveur; let port;

async function nettoyer(c) {
  await c.query('DELETE FROM tuile WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM commune_fiche WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000981', 'Territoire Accueil', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99981', 'Accueil A', 'accueil-a', true, 'active'), ($2, $3, '99982', 'Accueil B', 'accueil-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'accueil@essai.invalid', 'Admin Accueil') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/accueil-a/', $2, $3, 'provisoire'), ($1, '/accueil-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, telephone) VALUES ($1, $2, '02 00 00 00 00')`, [A, T]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1',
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

const habitant = async (chemin) => {
  const r = await appeler(port, { hote: HOTE, chemin });
  return { status: r.status, text: async () => r.corps };
};
const admin = (qui, methode, corps) => fetch(`http://127.0.0.1:${port}/api/admin/accueil`, {
  method: methode, headers: { 'x-essai': qui, 'content-type': 'application/json' }, ...(corps && { body: JSON.stringify(corps) }),
});
const libelles = (html) => [...html.matchAll(/<span class="tuile-libelle">([^<]*)<\/span>/g)].map((m) => m[1]);
const grilleDe = async (slug) => {
  const html = await (await habitant(`/${slug}/`)).text();
  return libelles(html.match(/<nav class="rubriques"[\s\S]*?<\/nav>/)[0]);
};

test('grille par défaut : les mêmes 16 tuiles dans les deux communes', opts, async () => {
  assert.deepEqual(await grilleDe('accueil-a'), DEFAUT);
  assert.deepEqual(await grilleDe('accueil-b'), DEFAUT);
  const r = await (await admin('A', 'GET')).json();
  assert.equal(r.personnalisee, false);
  assert.equal(r.tuiles.length, 16);
});

test('la mairie réordonne, masque et ajoute : l’habitant le voit, l’autre commune non', opts, async () => {
  const r = await admin('A', 'PUT', { tuiles: [
    { module: 'mairie' }, { module: 'actualites' }, { module: 'agenda', visible: false },
    { libelle: 'Bibliothèque', url: 'https://bibliotheque.essai.invalid/' },
  ] });
  assert.equal(r.status, 200);
  // Les tuiles par défaut non envoyées sont remises, visibles, à la fin : la
  // mairie les masque, elle ne les retire pas.
  const vues = await grilleDe('accueil-a');
  assert.ok(!vues.includes('Agenda'), 'tuile masquée');
  assert.ok(vues.includes('Bibliothèque'));
  assert.deepEqual([...vues].filter((l) => l !== 'Bibliothèque').sort(), DEFAUT.filter((l) => l !== 'Agenda').sort());
  assert.deepEqual(await grilleDe('accueil-b'), DEFAUT);
  const html = await (await habitant('/accueil-a/')).text();
  assert.match(html, /href="https:\/\/bibliotheque\.essai\.invalid\/" rel="noopener" target="_blank"/);
  // L’admin voit la tuile masquée, l’habitant non.
  const g = await (await admin('A', 'GET')).json();
  // Grille regroupée par catégorie (décision 0087), dans l’ordre envoyé.
  const voir = (r) => g.tuiles.filter((t) => t.rubrique === r).map((t) => [t.libelle, t.visible]);
  assert.deepEqual([...new Set(g.tuiles.map((t) => t.rubrique))].slice(0, 3), ['contacts', 'actualite', 'liens']);
  assert.deepEqual(voir('contacts')[0], ['Contacter la mairie', true]);
  assert.deepEqual(voir('actualite').slice(0, 2), [['Actualités', true], ['Agenda', false]]);
  assert.deepEqual(voir('liens'), [['Bibliothèque', true]]);
  assert.equal(g.tuiles.length, DEFAUT.length + 1);
  const journal = await enSuperAdmin(url, (c) => c.query(`SELECT count(*)::int AS n FROM journal_admin WHERE commune_id = $1 AND action = 'accueil.modifier'`, [A]).then((x) => x.rows[0].n));
  assert.ok(journal >= 1);
});

test('tuiles par défaut : toujours dans la grille, jamais proposées à l’ajout', opts, async () => {
  // Grille enregistrée avant l’arrivée d’une tuile par défaut (cas des grilles
  // pleines, que les migrations sautaient) : la console la montre quand même.
  await enSuperAdmin(url, async (c) => {
    await c.query('DELETE FROM tuile WHERE commune_id = $1', [B]);
    await c.query(`INSERT INTO tuile (territoire_id, commune_id, module, zone, ordre, visible) VALUES ($1, $2, 'mairie', 'accueil', 1, true), ($1, $2, 'marches', 'accueil', 2, false), ($1, $2, 'carburants', 'accueil', 3, true)`, [T, B]);
  });
  const g = await (await admin('B', 'GET')).json();
  // Une tuile « Carburants » d’avant la migration 0058 (déjà une carte de « L’essentiel ») reste lisible.
  assert.equal(g.tuiles.length, DEFAUT.length + 1);
  assert.deepEqual(g.tuiles.slice(0, 2).map((t) => [t.module, t.visible]), [['mairie', true], ['marches', false]], 'une tuile masquée le reste');
  assert.ok(g.tuiles.some((t) => t.module === 'services' && t.visible));
  // Ni les tuiles par défaut, ni les cartes de « L’essentiel » ne se proposent à l’ajout.
  // (décision 0087 : plus aucun ajout de tuile, seulement des liens externes).
  assert.equal(g.modules, undefined);
  assert.ok(g.categories.some((c) => c.code === 'utiles' && c.libelle === 'Liens utiles'));
  // L’enregistrement remet les tuiles par défaut manquantes, la masquée reste masquée.
  assert.equal((await admin('B', 'PUT', { tuiles: [{ module: 'mairie' }, { module: 'marches', visible: false }] })).status, 200);
  const ecrites = await enSuperAdmin(url, (c) => c.query(`SELECT module, visible FROM tuile WHERE commune_id = $1 AND zone = 'accueil'`, [B]).then((x) => x.rows));
  assert.equal(ecrites.length, DEFAUT.length);
  assert.ok(!ecrites.some((t) => ['carburants', 'transports'].includes(t.module)));
  assert.deepEqual(ecrites.filter((t) => !t.visible).map((t) => t.module), ['marches']);
  await enSuperAdmin(url, (c) => c.query('DELETE FROM tuile WHERE commune_id = $1', [B]));
});

test('catégories : ordre choisi par la mairie, lien externe dans la sienne', opts, async () => {
  const lien = { libelle: 'Portail famille', url: 'https://famille.essai.invalid/' };
  const titres = async () => [...(await (await habitant('/accueil-b/')).text()).matchAll(/<h2 id="rubrique-(\w+)">/g)].map((m) => m[1]);
  assert.deepEqual(await titres(), ['demarches', 'actualite', 'participer', 'contacts', 'annuaires']);
  assert.equal((await admin('B', 'PUT', { tuiles: [{ module: 'associations' }, { ...lien, rubrique: 'demarches' }, { module: 'mel' }, { module: 'agenda' }] })).status, 200);
  assert.deepEqual((await titres()).slice(0, 3), ['annuaires', 'demarches', 'actualite']);
  assert.deepEqual((await grilleDe('accueil-b')).slice(0, 5), ['Associations', 'Entreprises et services', 'Portail famille', 'MEL', 'Je viens d’emménager']);
  const g = await (await admin('B', 'GET')).json();
  assert.equal(g.tuiles.find((t) => t.url).rubrique, 'demarches');
  assert.equal((await admin('B', 'PUT', { tuiles: [{ ...lien, rubrique: 'inconnue' }] })).status, 400);
  // La base refuse une catégorie sur une tuile de la plateforme.
  await assert.rejects(enSuperAdmin(url, (c) => c.query(`UPDATE tuile SET rubrique = 'utiles' WHERE commune_id = $1 AND module = 'mel'`, [B])), /tuile_rubrique_lien/);
  await enSuperAdmin(url, (c) => c.query('DELETE FROM tuile WHERE commune_id = $1', [B]));
});

test('grille refusée : module inconnu, doublon, lien non https, tout masqué', opts, async () => {
  for (const tuiles of [
    [{ module: 'inexistant' }],
    [{ module: 'agenda' }, { module: 'agenda' }],
    [{ libelle: 'Site', url: 'http://site.essai.invalid/' }],
    [{ module: 'agenda', visible: false }],
    [],
  ]) assert.equal((await admin('B', 'PUT', { tuiles })).status, 400, JSON.stringify(tuiles));
  assert.deepEqual(await grilleDe('accueil-b'), DEFAUT);
});

test('A ne voit ni ne modifie la grille de B (la base l’interdit)', opts, async () => {
  await admin('B', 'PUT', { tuiles: [{ module: 'meteo' }] });
  const ecrites = await enSuperAdmin(url, (c) => c.query('SELECT commune_id FROM tuile WHERE territoire_id = $1 AND module = $2', [T, 'meteo']).then((x) => x.rows));
  assert.deepEqual(ecrites.map((x) => x.commune_id), [B]);
  // A relit sa propre grille, sans la tuile de B.
  const g = await (await admin('A', 'GET')).json();
  assert.ok(!g.tuiles.some((t) => t.module === 'meteo'));
  // Écriture directe sous le contexte de A sur une ligne de B : refusée par la RLS.
  const { withContext } = await import('../../db/contexte.js');
  const n = await withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U }, (q) => q.query(`UPDATE tuile SET visible = false WHERE commune_id = $1`, [B]).then((x) => x.rowCount));
  assert.equal(n, 0);
  await admin('B', 'PUT', { tuiles: DEFAUT.map((_, i) => ({ module: ['actualites', 'agenda', 'signaler', 'mel', 'participer', 'mairie', 'meteo', 'dechets', 'urbanisme'][i] })) });
});

test('pages obligatoires : pied de page partout, rien d’inventé', opts, async () => {
  for (const p of ['', 'plan-du-site', 'mentions-legales', 'donnees-personnelles', 'accessibilite']) {
    const r = await habitant(`/accueil-a/${p}`);
    assert.equal(r.status, 200, p);
    const html = await r.text();
    for (const lien of ['plan-du-site', 'mentions-legales', 'donnees-personnelles', 'accessibilite']) {
      assert.match(html, new RegExp(`<footer>[\\s\\S]*href="/accueil-a/${lien}"`), `${p} → ${lien}`);
    }
  }
  const ml = await (await habitant('/accueil-a/mentions-legales')).text();
  assert.match(ml, /02 00 00 00 00/);
  assert.match(ml, /<dt>Adresse<\/dt><dd>Information indisponible pour l’instant\.<\/dd>/, 'adresse absente = indisponible');
  assert.match(ml, /Territoire Accueil/);
  // Encart de l’auteur (comme la page « Partager » de MAT) : dernier bloc, lien LinkedIn annoncé, vignette servie.
  assert.match(ml, /<h2>Auteur de la plateforme<\/h2>[\s\S]*href="https:\/\/www\.linkedin\.com\/in\/fabrice-auffret-166b7bb7\/" target="_blank" rel="noopener noreferrer">[\s\S]*Suivre sur LinkedIn<span class="visually-hidden"> \(nouvelle fenêtre\)<\/span><\/a>/);
  assert.match(ml, /<img src="\/accueil-a\/auteur\.webp" alt=""/, 'vignette décorative : le nom la suit');
  assert.ok(ml.indexOf('Auteur de la plateforme') > ml.indexOf('licence libre MIT'), 'l’encart vient en fin de page');
  const vignette = await appeler(port, { hote: HOTE, chemin: '/accueil-a/auteur.webp' });
  assert.equal(vignette.status, 200);
  assert.match(vignette.headers['content-type'], /image\/webp/);
  // La commune est responsable, l’intercommunalité sous-traitante (décision 0095).
  const rgpd = await (await habitant('/accueil-a/donnees-personnelles')).text();
  assert.match(rgpd, /La commune de Accueil A est responsable du traitement[^<]*Territoire Accueil, son sous-traitant/);
  const plan = await (await habitant('/accueil-a/plan-du-site')).text();
  assert.match(plan, /Contacter la mairie/);
  assert.doesNotMatch(plan, />Agenda</, 'une tuile masquée ne figure pas au plan');
  const a11y = await (await habitant('/accueil-a/accessibilite')).text();
  assert.match(a11y, /non conforme/);
  assert.equal((await habitant('/accueil-inconnue/accessibilite')).status, 404);
});
