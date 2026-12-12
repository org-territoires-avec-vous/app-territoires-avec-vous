// FAQ de MEL partagée (T28, décision 0057) : la mairie propose une entrée ;
// l’intercommunalité voit qui a déjà sa réponse, valide (texte relu, {commune})
// ou refuse (motif obligatoire) ; validée, l’entrée du territoire répond dans
// toute commune sans réponse propre (la plus locale gagne) ; la copie locale
// n’est jamais retirée d’office ; l’intercommunalité ne lit aucune question
// d’habitant, même quand elle intervient dans une commune.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(8401); const T2 = uid(8402);
const A = uid(8411); const B = uid(8412); const C = uid(8413); const Z = uid(8414);
const U = uid(8491);
const HOTE = 'faq-partage.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
  Z: { utilisateur_id: U, role: 'admin_commune', territoire_id: T2, commune_id: Z },
  T: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
  T2: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T2, commune_id: null },
};

let pool; let serveur; let port;

async function nettoyer(c) {
  for (const t of [T, T2]) {
    await c.query('DELETE FROM mel_question WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM faq_proposition WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM faq_entree WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [t]);
  }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000841', 'CC Partage', true), ($2, '999000842', 'CC Ailleurs partage', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $5, '99841', 'Partage A', 'partage-a', true, 'active'),
                     ($2, $5, '99842', 'Partage B', 'partage-b', true, 'active'),
                     ($3, $5, '99843', 'Partage C', 'partage-c', true, 'active'),
                     ($4, $6, '99844', 'Partage Z', 'partage-z', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, C, Z, T, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'partage-8491@essai.invalid', 'Admin partage') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/partage-a/', $2, $3, 'provisoire'), ($1, '/partage-b/', $2, $4, 'provisoire'), ($1, '/partage-c/', $2, $5, 'provisoire')`,
    [HOTE, T, A, B, C]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', sourcesFiche: sourcesHorsLigne,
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
const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => http('127.0.0.1', chemin, { methode, corps, qui });
const demander = (commune, question) => http(HOTE, `/${commune}/api/mel`, { methode: 'POST', corps: { question } }).then((r) => r.corps);
const QUESTION = 'Où déposer les encombrants ?';
let faqA; let faqB; let prop;

test('la mairie A propose son entrée ; commentaire facultatif ; une seule proposition en attente', opts, async () => {
  faqA = (await admin('A', '/api/admin/mel/faq', { question: QUESTION, reponse: 'À la déchetterie de Partage A, rue du Stade.' })).corps.id;
  faqB = (await admin('B', '/api/admin/mel/faq', { question: 'Comment déposer mes encombrants ?', reponse: 'Prenez rendez-vous à la mairie de B.' })).corps.id;
  assert.equal((await admin('B', `/api/admin/mel/faq/${faqA}/proposer`, {})).status, 404, 'B ne propose pas l’entrée de A');
  assert.equal((await admin('Z', `/api/admin/mel/faq/${faqA}/proposer`, {})).status, 404);
  assert.equal((await admin('A', `/api/admin/mel/faq/${faqA}/proposer`, { commentaire: 'x'.repeat(501) })).status, 400);
  const r = await admin('A', `/api/admin/mel/faq/${faqA}/proposer`, { commentaire: 'Utile partout.' });
  assert.equal(r.status, 201, JSON.stringify(r.corps));
  prop = r.corps.id;
  assert.equal((await admin('A', `/api/admin/mel/faq/${faqA}/proposer`, {})).status, 409);
  const e = (await admin('A', '/api/admin/mel/faq')).corps.entrees.find((x) => x.id === faqA);
  assert.equal(e.proposition.statut, 'proposee');
  assert.equal(e.active, true, 'l’entrée locale reste active');
  const j = await enSuperAdmin(url, (c) => c.query(`SELECT action FROM journal_admin WHERE cible = $1`, [faqA]).then((x) => x.rows));
  assert.ok(j.some((x) => x.action === 'mel.proposer'));
});

test('l’intercommunalité voit la proposition, la commune d’origine et qui a déjà sa réponse ; l’autre territoire non', opts, async () => {
  const d = (await admin('T', '/api/admin/territoire/mel')).corps;
  const p = d.propositions.find((x) => x.id === prop);
  assert.equal(p.commune, 'Partage A');
  assert.equal(p.commentaire, 'Utile partout.');
  assert.deepEqual(p.communes_avec_reponse, ['Partage B']);
  assert.deepEqual((await admin('T2', '/api/admin/territoire/mel')).corps.propositions, []);
  assert.equal((await admin('T2', `/api/admin/territoire/mel/propositions/${prop}/valider`, { question: 'x', reponse: 'y' })).status, 404);
  assert.equal((await admin('A', `/api/admin/territoire/mel/propositions/${prop}/valider`, { question: 'x', reponse: 'y' })).status, 403);
});

test('refus : motif obligatoire ; la mairie voit le motif et peut reproposer', opts, async () => {
  assert.equal((await admin('T', `/api/admin/territoire/mel/propositions/${prop}/refuser`, { motif: ' ' })).status, 400);
  assert.equal((await admin('T', `/api/admin/territoire/mel/propositions/${prop}/refuser`, { motif: 'Adresse propre à la commune.' })).status, 200);
  assert.equal((await admin('T', `/api/admin/territoire/mel/propositions/${prop}/refuser`, { motif: 'Encore' })).status, 409);
  const e = (await admin('A', '/api/admin/mel/faq')).corps.entrees.find((x) => x.id === faqA);
  assert.deepEqual([e.proposition.statut, e.proposition.motif], ['refusee', 'Adresse propre à la commune.']);
  const r = await admin('A', `/api/admin/mel/faq/${faqA}/proposer`, {});
  assert.equal(r.status, 201);
  prop = r.corps.id;
});

test('validée avec {commune} : répond dans C (sans réponse propre), pas dans A ni B (la plus locale gagne)', opts, async () => {
  const v = await admin('T', `/api/admin/territoire/mel/propositions/${prop}/valider`,
    { question: QUESTION, reponse: 'Les encombrants de {commune} vont à la déchetterie intercommunale.' });
  assert.equal(v.status, 200, JSON.stringify(v.corps));
  const c = await demander('partage-c', QUESTION);
  assert.equal(c.origine, 'faq');
  assert.equal(c.reponse, 'Les encombrants de Partage C vont à la déchetterie intercommunale.');
  assert.equal((await demander('partage-a', QUESTION)).reponse, 'À la déchetterie de Partage A, rue du Stade.');
  // Jamais d’office : l’entrée de A reste active ; A la retire elle-même, et le territoire répond.
  const e = (await admin('A', '/api/admin/mel/faq')).corps.entrees.find((x) => x.id === faqA);
  assert.deepEqual([e.active, e.proposition.statut], [true, 'validee']);
  await admin('A', `/api/admin/mel/faq/${faqA}`, { question: e.question, reponse: e.reponse, active: false }, 'PUT');
  assert.equal((await demander('partage-a', QUESTION)).reponse, 'Les encombrants de Partage A vont à la déchetterie intercommunale.');
  const d = (await admin('T', '/api/admin/territoire/mel')).corps;
  assert.ok(d.entrees.some((x) => x.id === v.corps.entree_id && x.source === 'partage'));
  const j = await enSuperAdmin(url, (q) => q.query(`SELECT action FROM journal_admin WHERE cible = $1 ORDER BY id`, [prop]).then((x) => x.rows));
  assert.deepEqual(j.map((x) => x.action), ['mel.valider_partage']);
});

test('saisie directe par l’intercommunalité ; une mairie ne l’écrit pas, même par la base', opts, async () => {
  const r = await admin('T', '/api/admin/territoire/mel/faq', { question: 'Où est le siège de la communauté de communes ?', reponse: 'Au 1 place de la CC.' });
  assert.equal(r.status, 201);
  assert.equal((await admin('T', `/api/admin/territoire/mel/faq/${r.corps.id}`, { question: 'Où est le siège de la communauté de communes ?', reponse: 'Au 2 place de la CC.', active: true }, 'PUT')).status, 200);
  assert.equal((await admin('T2', `/api/admin/territoire/mel/faq/${r.corps.id}`, { question: 'x', reponse: 'y' }, 'PUT')).status, 404);
  assert.equal((await admin('A', '/api/admin/territoire/mel/faq', { question: 'x', reponse: 'y' })).status, 403);
  assert.equal((await admin('A', `/api/admin/mel/faq/${r.corps.id}`, { question: 'x', reponse: 'y', active: false }, 'PUT')).status, 404);
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U },
    (q) => q.query(`INSERT INTO faq_entree (territoire_id, question, reponse, source) VALUES ($1, 'Pirate', 'x', 'saisie')`, [T])), /row-level security/);
  const n = await withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U },
    (q) => q.query(`UPDATE faq_entree SET reponse = 'Pirate' WHERE id = $1`, [r.corps.id]).then((x) => x.rowCount));
  assert.equal(n, 0);
  assert.equal((await demander('partage-b', 'Où est le siège de la communauté de communes ?')).reponse, 'Au 2 place de la CC.');
});

test('suggestions : une question présente dans deux communes, sans entrée du territoire', opts, async () => {
  await admin('A', '/api/admin/mel/faq', { question: 'Horaires de la bibliothèque', reponse: 'Mercredi.' });
  await enSuperAdmin(url, (c) => c.query(`INSERT INTO faq_entree (territoire_id, commune_id, question, reponse, source) VALUES ($1, $2, 'Bibliothèque : horaires ?', 'Jeudi.', 'saisie')`, [T, B]));
  const s = (await admin('T', '/api/admin/territoire/mel')).corps.suggestions;
  assert.deepEqual(s.map((x) => x.communes), [['Partage A', 'Partage B']]);
});

test('l’intercommunalité ne lit aucune question d’habitant, même en intervenant dans une commune', opts, async () => {
  await demander('partage-a', 'Ma question personnelle ?');
  const tous = await enSuperAdmin(url, (c) => c.query('SELECT count(*)::int AS n FROM mel_question WHERE territoire_id = $1', [T]).then((x) => x.rows[0].n));
  assert.ok(tous > 0);
  for (const ctx of [{ role: 'admin_territoire', territoire: T, utilisateur: U }, { role: 'admin_territoire', territoire: T, commune: A, utilisateur: U }]) {
    const n = await withContext(pool, ctx, (q) => q.query('SELECT count(*)::int AS n FROM mel_question').then((x) => x.rows[0].n));
    assert.equal(n, 0, JSON.stringify(ctx));
    const m = await withContext(pool, ctx, (q) => q.query(`UPDATE mel_question SET question = 'x' WHERE territoire_id = $1`, [T]).then((x) => x.rowCount));
    assert.equal(m, 0);
  }
  const a = await withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U },
    (q) => q.query('SELECT count(*)::int AS n FROM mel_question').then((x) => x.rows[0].n));
  assert.ok(a > 0, 'la mairie, elle, lit le journal de sa commune');
});
