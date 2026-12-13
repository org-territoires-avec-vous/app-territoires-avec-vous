// Entreprises et associations (T31, décision 0068). Sans réseau : le site
// communal et Sirene sont simulés.
//   • publiées sans relecture, avec leur source et leur date ;
//   • panne ⇒ rien retiré ; page lue sans association = échec, jamais « 0 » ;
//   • chute de plus de la moitié ⇒ liste précédente gardée, alerte ;
//   • « Masquer » (motif obligatoire) survit aux lectures suivantes ;
//   • A ne voit ni ne modifie l’annuaire de B.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import pg from 'pg';
import { urlBase, connecter, poserContexte, essai } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { tacheAnnuaire } from '../../lib/annuaire.js';
import { repondre } from '../../lib/mel.js';
import { ACCUEIL, PAGE_LISTE, PAGE_VIDE, PAGES_PAGINEES, PAGE_MAUVAISE, SIRENE } from '../fixtures/annuaire.js';

const url = urlBase('DATABASE_URL');
const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(7701); const T2 = uid(7702);
const A = uid(7711); const B = uid(7712); const Z = uid(7714);
const U = uid(7791);
const HOTE = 'annuaire.essai.invalid';
const SITE = 'https://www.annuaire-a.invalid/';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
};

// Le site de A et Sirene, simulés. `pageAsso` : ce que sert la page des associations.
let pageAsso = PAGE_LISTE; let sireneEnPanne = false; let siteEnPanne = false;
// `suite` : pages `?page=N` de la liste ; `suiteEnPanne` : la page N ne répond pas.
let suite = null; let suiteEnPanne = null;
const html = (t) => new Response(t, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
async function fetchAnnuaire(adresse) {
  const u = new URL(adresse);
  if (u.hostname === 'recherche-entreprises.api.gouv.fr') {
    if (sireneEnPanne) return new Response('', { status: 503 });
    const code = u.searchParams.get('code_commune');
    return new Response(JSON.stringify(SIRENE).replaceAll('"99601"', JSON.stringify(code)), { headers: { 'content-type': 'application/json' } });
  }
  if (u.hostname !== 'www.annuaire-a.invalid' || siteEnPanne) return new Response('', { status: 503 });
  if (u.pathname === '/') return html(ACCUEIL);
  if (u.pathname === '/vie-associative/' && suite) {
    const n = Number(u.searchParams.get('page') ?? 1);
    if (n === suiteEnPanne) return new Response('', { status: 503 });
    return suite[n] ? html(suite[n]) : new Response('', { status: 404 });
  }
  if (u.pathname === '/vie-associative/') return html(pageAsso);
  if (u.pathname === '/mauvaise/') return html(PAGE_MAUVAISE);
  return html('<html><head><title>Autre</title></head><body><main><h1>Autre</h1></main></body></html>');
}
const lookupAnnuaire = async () => [{ address: '203.0.113.10', family: 4 }];

let pool; let serveur; let port;
const mails = [];

async function nettoyer(c) {
  for (const t of [T, T2]) {
    await c.query('DELETE FROM mel_question WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM annuaire_masque WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM annuaire_fiche WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM commune_preference WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM commune_fiche WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [t]);
  }
}
async function oublierAlertes() {
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try { await c.query("DELETE FROM alerte_envoyee WHERE cle LIKE 'annuaire:%'"); } finally { await c.end(); }
}

before(async () => {
  if (opts.skip) return;
  await oublierAlertes();
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000771', 'CC Annuaire', true), ($2, '999000772', 'CC Ailleurs annuaire', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $4, '99771', 'Annu A', 'annu-a', true, 'active'),
                     ($2, $4, '99772', 'Annu B', 'annu-b', true, 'active'),
                     ($3, $5, '99773', 'Annu Z', 'annu-z', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, Z, T, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'annuaire-7791@essai.invalid', 'Admin annuaire') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query('INSERT INTO commune_fiche (commune_id, territoire_id, site_internet) VALUES ($1, $2, $3)', [A, T, SITE]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/annu-a/', $2, $3, 'provisoire'), ($1, '/annu-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', sourcesFiche: sourcesHorsLigne, fetchAnnuaire, lookupAnnuaire, limiteAnnuaire: () => true,
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
  }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
  await oublierAlertes();
});

function http(hote, chemin, { methode = 'GET', corps = null, qui = null } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { host: hote };
    if (corps !== null) headers['content-type'] = 'application/json';
    if (qui) headers['x-essai'] = qui;
    const req = request({ host: '127.0.0.1', port, path: chemin, method: methode, headers }, (res) => {
      const m = [];
      res.on('data', (x) => m.push(x));
      res.on('end', () => {
        const t = Buffer.concat(m).toString('utf8');
        resolve({ status: res.statusCode, corps: t.startsWith('{') ? JSON.parse(t) : t });
      });
    });
    req.on('error', reject);
    req.end(corps === null ? undefined : JSON.stringify(corps));
  });
}
const habitant = (commune, genre) => http(HOTE, `/${commune}/api/annuaire/${genre}`);
const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => http('127.0.0.1', chemin, { methode, corps, qui });
const lire = (genre, qui = 'A') => admin(qui, '/api/admin/annuaire/lire', { genre });
const nomsHabitant = async (commune = 'annu-a', genre = 'associations') => (await habitant(commune, genre)).corps.fiches.map((f) => f.nom);

test('associations : page trouvée sur le site, publiées sans relecture, avec source et date', opts, async () => {
  const r = await lire('association');
  assert.equal(r.status, 200);
  assert.equal(r.corps.ok, true, r.corps.etat);
  assert.match(r.corps.etat, /^4 association\(s\) publiée\(s\)/);
  const h = (await habitant('annu-a', 'associations')).corps;
  assert.deepEqual(h.fiches.map((f) => f.nom).sort(), ['Chorale des Trois Rivières', 'Comité des fêtes', 'Football Club Fictif', 'Tennis de table']);
  assert.equal(h.source_url, `${SITE}vie-associative/`);
  assert.ok(h.lu_le);
  assert.equal(h.fiches.find((f) => f.nom === 'Tennis de table').email, 'tt@essai.invalid');
  // B (même territoire) n’a pas de site : rien, et rien de A.
  assert.deepEqual(await nomsHabitant('annu-b'), []);
});

test('panne du site : rien n’est retiré, l’état nomme la panne', opts, async () => {
  siteEnPanne = true;
  try {
    const r = await lire('association');
    assert.equal(r.corps.ok, false);
    assert.match(r.corps.etat, /^indisponible/);
  } finally { siteEnPanne = false; }
  assert.equal((await nomsHabitant()).length, 4);
});

test('page lue sans aucune association reconnue : échec, jamais « 0 », liste gardée', opts, async () => {
  pageAsso = PAGE_VIDE;
  try {
    const r = await lire('association');
    assert.equal(r.corps.ok, false);
    assert.match(r.corps.etat, /aucune association reconnue/);
  } finally { pageAsso = PAGE_LISTE; }
  assert.equal((await nomsHabitant()).length, 4);
});

test('chute de plus de la moitié : non appliquée ; une baisse ordinaire l’est', opts, async () => {
  pageAsso = PAGE_LISTE.replace(/<h2>Culture et loisirs<\/h2>[\s\S]*?<\/ul>/, '').replace(/<li><strong>Tennis de table[\s\S]*?<\/li>/, '<li>Contact</li>');
  try {
    const r = await lire('association');
    assert.equal(r.corps.ok, false);
    assert.match(r.corps.etat, /^anomalie : 1 association\(s\) lue\(s\) contre 4/);
    assert.equal((await nomsHabitant()).length, 4);
    // Trois sur quatre : appliqué, la disparue est retirée.
    pageAsso = PAGE_LISTE.replace('<strong>Tennis de table</strong>', '<strong>Contact</strong>');
    const r2 = await lire('association');
    assert.equal(r2.corps.ok, true, r2.corps.etat);
    assert.match(r2.corps.etat, /3 association\(s\) publiée\(s\), 1 retirée\(s\) de la source/);
    assert.ok(!(await nomsHabitant()).includes('Tennis de table'));
  } finally { pageAsso = PAGE_LISTE; }
  assert.equal((await lire('association')).corps.ok, true);
});

test('entreprises : Sirene filtré, publié, adresse et activité', opts, async () => {
  const r = await lire('entreprise');
  assert.equal(r.corps.ok, true, r.corps.etat);
  const h = (await habitant('annu-a', 'entreprises')).corps;
  assert.deepEqual(h.fiches.map((f) => f.nom).sort(), ['COIFF’ADOM', 'LA TABLE', 'ÉPICERIE DU BOURG']);
  assert.equal(h.fiches.find((f) => f.nom === 'LA TABLE').activite, 'Restauration');
  // Sirene en panne : rien retiré.
  sireneEnPanne = true;
  try { assert.equal((await lire('entreprise')).corps.ok, false); } finally { sireneEnPanne = false; }
  assert.equal((await habitant('annu-a', 'entreprises')).corps.fiches.length, 3);
});

test('masquer : motif obligatoire, survit à la lecture suivante, réversible ; B ne masque rien de A', opts, async () => {
  const { corps } = await admin('A', '/api/admin/annuaire');
  const f = corps.associations.fiches.find((x) => x.nom === 'Comité des fêtes');
  assert.ok(f);
  assert.equal((await admin('A', '/api/admin/annuaire/masquer', { genre: 'association', cle: f.cle, motif: ' ' })).status, 400);
  assert.equal((await admin('B', '/api/admin/annuaire/masquer', { genre: 'association', cle: f.cle, motif: 'essai' })).status, 404);
  assert.equal((await admin('A', '/api/admin/annuaire/masquer', { genre: 'association', cle: f.cle, motif: 'Association dissoute' })).status, 200);
  assert.ok(!(await nomsHabitant()).includes('Comité des fêtes'));
  assert.equal((await lire('association')).corps.ok, true);
  assert.ok(!(await nomsHabitant()).includes('Comité des fêtes'), 'toujours masquée après une nouvelle lecture');
  const vue = (await admin('A', '/api/admin/annuaire')).corps.associations.fiches.find((x) => x.cle === f.cle);
  assert.equal(vue.masque_motif, 'Association dissoute');
  assert.equal((await admin('B', '/api/admin/annuaire')).corps.associations.fiches.length, 0, 'B ne lit pas l’annuaire de A');
  assert.equal((await admin('A', '/api/admin/annuaire/afficher', { genre: 'association', cle: f.cle })).status, 200);
  assert.ok((await nomsHabitant()).includes('Comité des fêtes'));
});

test('page des associations : adresse en https seulement ; lue telle quelle', opts, async () => {
  assert.equal((await admin('A', '/api/admin/annuaire/page', { associations_page: 'http://x.invalid/a' }, 'PUT')).status, 400);
  const r = await admin('A', '/api/admin/annuaire/page', { associations_page: `${SITE}vie-associative/` }, 'PUT');
  assert.equal(r.status, 200);
  assert.equal((await lire('association')).corps.ok, true);
  assert.equal((await admin('A', '/api/admin/annuaire/page', { associations_page: null }, 'PUT')).corps.associations_page, null);
  assert.equal((await lire('association')).corps.ok, true);
});

test('liste en plusieurs pages : « 2 », « 3 », « Suivant » lus, sans doublon ; une page en panne ⇒ rien retiré', opts, async () => {
  suite = PAGES_PAGINEES;
  try {
    const r = await lire('association');
    assert.equal(r.corps.ok, true, r.corps.etat);
    assert.match(r.corps.etat, /^5 association\(s\) publiée\(s\) sur 3 pages/);
    assert.deepEqual((await nomsHabitant()).sort(), ['Chorale des Trois Rivières', 'Club de pétanque', 'Comité des fêtes', 'Football Club Fictif', 'Tennis de table']);
    // La page 3 ne répond plus : la liste n’est pas lue à moitié.
    suiteEnPanne = 3;
    const r2 = await lire('association');
    assert.equal(r2.corps.ok, false);
    assert.match(r2.corps.etat, /^indisponible : page 3 de la liste injoignable/);
    assert.ok((await nomsHabitant()).includes('Club de pétanque'), 'rien n’est retiré');
  } finally { suite = null; suiteEnPanne = null; }
  assert.equal((await lire('association')).corps.ok, true);
  assert.equal((await nomsHabitant()).length, 4);
});

test('mauvaise adresse de page : la corriger retire ce qui y a été lu, sans garde-fou de chute ; les masques restent', opts, async () => {
  const comite = (await admin('A', '/api/admin/annuaire')).corps.associations.fiches.find((x) => x.nom === 'Comité des fêtes');
  assert.equal((await admin('A', '/api/admin/annuaire/masquer', { genre: 'association', cle: comite.cle, motif: 'Dissoute' })).status, 200);
  assert.equal((await admin('A', '/api/admin/annuaire/page', { associations_page: `${SITE}mauvaise/` }, 'PUT')).corps.retirees, 4);
  assert.equal((await lire('association')).corps.ok, true);
  assert.equal((await nomsHabitant()).length, 10);
  // Corrigée : les dix fiches de la mauvaise page s’en vont, la bonne est lue
  // (4 contre 10 aurait été refusé comme une chute).
  const r = await admin('A', '/api/admin/annuaire/page', { associations_page: `${SITE}vie-associative/` }, 'PUT');
  assert.equal(r.corps.retirees, 10);
  const vue = (await admin('A', '/api/admin/annuaire')).corps.associations;
  assert.equal(vue.fiches.length, 0);
  assert.equal(vue.url, null);
  assert.match(vue.etat, /^adresse de la page changée : 10 association\(s\) lue\(s\) retirée\(s\)/);
  assert.equal((await nomsHabitant()).length, 0);
  // Même adresse renvoyée : rien n’est retiré.
  assert.equal((await lire('association')).corps.ok, true);
  assert.equal((await admin('A', '/api/admin/annuaire/page', { associations_page: `${SITE}vie-associative/` }, 'PUT')).corps.retirees, 0);
  assert.deepEqual((await nomsHabitant()).sort(), ['Chorale des Trois Rivières', 'Football Club Fictif', 'Tennis de table'], 'le masque a survécu');
  // B ne touche pas à A.
  assert.equal((await admin('B', '/api/admin/annuaire/page', { associations_page: `${SITE}mauvaise/` }, 'PUT')).corps.retirees, 0);
  assert.equal((await nomsHabitant()).length, 3);
  await admin('B', '/api/admin/annuaire/page', { associations_page: null }, 'PUT');
  assert.equal((await admin('A', '/api/admin/annuaire/afficher', { genre: 'association', cle: comite.cle })).status, 200);
  assert.equal((await admin('A', '/api/admin/annuaire/page', { associations_page: null }, 'PUT')).corps.retirees, 4);
  assert.equal((await lire('association')).corps.ok, true);
  assert.equal((await nomsHabitant()).length, 4);
});

test('effacer les associations lues : la mairie défait une mauvaise lecture ; B n’efface rien de A', opts, async () => {
  assert.equal((await nomsHabitant()).length, 4);
  assert.equal((await admin('B', '/api/admin/annuaire/effacer', {})).corps.retirees, 0);
  assert.equal((await nomsHabitant()).length, 4);
  const r = await admin('A', '/api/admin/annuaire/effacer', {});
  assert.equal(r.status, 200);
  assert.equal(r.corps.retirees, 4);
  assert.equal((await nomsHabitant()).length, 0);
  assert.match((await admin('A', '/api/admin/annuaire')).corps.associations.etat, /^liste effacée par la mairie : 4/);
  assert.equal((await lire('association')).corps.ok, true);
  assert.equal((await nomsHabitant()).length, 4);
});

test('cloisonnement en base : le public ne lit pas les tables ; B ne lit ni n’écrit A', opts, async () => {
  const c = await connecter(url);
  try {
    await c.query('BEGIN');
    await essai(c, async () => {
      await poserContexte(c, { role: 'public', territoire: T, commune: A });
      assert.equal((await c.query('SELECT count(*)::int AS n FROM annuaire_fiche')).rows[0].n, 0);
      assert.equal((await c.query('SELECT count(*)::int AS n FROM annuaire_masque')).rows[0].n, 0);
      assert.ok((await c.query("SELECT count(*)::int AS n FROM app.annuaire('association')")).rows[0].n > 0);
    });
    await essai(c, async () => {
      await poserContexte(c, { role: 'admin_commune', territoire: T, commune: B, utilisateur: U });
      assert.equal((await c.query('SELECT count(*)::int AS n FROM annuaire_fiche WHERE commune_id = $1', [A])).rows[0].n, 0);
      await assert.rejects(c.query(
        `INSERT INTO annuaire_masque (territoire_id, commune_id, genre, cle, nom, motif) VALUES ($1, $2, 'association', 'nom:x', 'X', 'essai')`, [T, A],
      ), /row-level security/);
    });
    await essai(c, async () => {
      await poserContexte(c, { role: 'admin_commune', territoire: T, commune: B, utilisateur: U });
      // Une mairie n’écrit pas les fiches : c’est la lecture des sources.
      await assert.rejects(c.query(
        `INSERT INTO annuaire_fiche (territoire_id, commune_id, genre, cle, nom, source) VALUES ($1, $2, 'association', 'nom:y', 'Y', 'site_commune')`, [T, B],
      ), /row-level security/);
    });
    await essai(c, async () => {
      await poserContexte(c, { role: 'systeme', territoire: T, commune: B });
      await assert.rejects(c.query(
        `INSERT INTO annuaire_fiche (territoire_id, commune_id, genre, cle, nom, source) VALUES ($1, $2, 'association', 'nom:y', 'Y', 'site_commune')`, [T, A],
      ), /row-level security/);
    });
  } finally { await c.query('ROLLBACK').catch(() => {}); await c.end(); }
});

test('tâche : sans site, aucun essai d’alerte ; régression d’une liste existante ⇒ une alerte par jour', opts, async () => {
  await enSuperAdmin(url, (c) => c.query(
    'UPDATE commune_preference SET associations_le = now() - interval \'8 days\', associations_essai_le = NULL WHERE commune_id = $1', [A],
  ));
  const envoyerMail = async (m) => { mails.push(m); };
  const config = { email: 'supervision@essai.invalid' };
  siteEnPanne = true;
  try {
    const r = await tacheAnnuaire(pool, { envoyerMail, config, fetch: fetchAnnuaire, lookup: lookupAnnuaire, pauseMs: 0, communes: [A, B] });
    const a = r.find((x) => x.commune_id === A && x.genre === 'association');
    assert.equal(a.ok, false);
    assert.equal(a.alerte, true);
    const b = r.find((x) => x.commune_id === B && x.genre === 'association');
    assert.equal(b.sansSource, true);
    assert.equal(b.alerte, undefined, 'une commune sans site n’a jamais eu de liste : rien n’a régressé');
    // Relancée aussitôt : rien n’est relu (échec retenté demain), aucune 2ᵉ alerte.
    const r2 = await tacheAnnuaire(pool, { envoyerMail, config, fetch: fetchAnnuaire, lookup: lookupAnnuaire, pauseMs: 0, communes: [A, B] });
    assert.ok(!r2.some((x) => x.commune_id === A && x.genre === 'association'));
  } finally { siteEnPanne = false; }
  assert.equal(mails.filter((m) => /Annu A/.test(m.sujet)).length, 1);
  assert.equal((await nomsHabitant()).length, 4, 'la liste précédente reste');
});

test('MEL lit la même table : la liste entière sur « associations », les seules fiches concernées sinon', opts, async () => {
  const ia = { budget: 1e9, cout: () => 0, async repondre(m) { this.derniers = m.at(-1).content; return { texte: 'ok', entree: 1, sortie: 1 }; } };
  const a = { territoire_id: T, commune_id: A };
  await repondre(pool, a, 'Quelles associations sportives dans la commune ?', { ia });
  assert.match(ia.derniers, /Association : Football Club Fictif/);
  assert.match(ia.derniers, /Association : Comité des fêtes/);
  assert.doesNotMatch(ia.derniers, /Entreprise :/);
  await repondre(pool, a, 'Où trouver une épicerie ?', { ia });
  assert.match(ia.derniers, /Entreprise : ÉPICERIE DU BOURG/);
  assert.doesNotMatch(ia.derniers, /LA TABLE|Association :/);
});
