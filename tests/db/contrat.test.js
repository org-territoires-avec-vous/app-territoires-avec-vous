// Contrat de sous-traitance (décision 0095) : la mairie seule accepte, la preuve
// ne se modifie pas, A ne voit ni n’accepte pour B.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { appeler } from './http.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(12201); const U = uid(12291);
const HOTE = 'contrat.essai.invalid';
// Une preuve ne se supprime pas (c’est voulu) : chaque passage prend un exploitant neuf.
Object.assign(process.env, { EXPLOITANT_NOM: `Exploitant ${Date.now()}`, EXPLOITANT_ADRESSE: '1 rue, Essai', EXPLOITANT_REPRESENTANT: 'Camille Essai', EXPLOITANT_SIREN: '' });
const COMMUNES = { A: uid(12211), B: uid(12212) };
const admin = (c, plus = {}) => ({ utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: COMMUNES[c], ...plus });
const ADMINS = { A: admin('A'), B: admin('B'), controle: admin('A', { controle: true }), T: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null } };
let pool; let serveur; let port; let panne = false;
const mails = [];

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999122001', 'CC Contrat', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '98221', 'Contrat A', 'contrat-a', true, 'en_arrivee'), ($2, $3, '98222', 'Contrat B', 'contrat-b', true, 'en_arrivee') ON CONFLICT (id) DO NOTHING`, [COMMUNES.A, COMMUNES.B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'contrat-12291@essai.invalid', 'Camille Essai') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query('DELETE FROM arrivee_etape WHERE territoire_id = $1', [T]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ($1, '/contrat-a/', $2, $3, 'provisoire'), ($1, '/contrat-b/', $2, $4, 'provisoire')`, [HOTE, T, COMMUNES.A, COMMUNES.B]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, email) VALUES ($1, $2, 'mairie-a@essai.invalid') ON CONFLICT (commune_id) DO NOTHING`, [COMMUNES.A, T]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null, sourcesFiche: sourcesHorsLigne,
    envoyerMail: async (m) => { if (panne) throw new Error('SMTP coupé'); mails.push(m); },
  }).listen(0);
  port = serveur.address().port;
});
after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections(); serveur?.close();
  await pool?.fermer();
});

const page = (qui, suite = '', cookie = '') => appeler(port, { hote: HOTE, chemin: `/contrat-${qui === 'B' ? 'b' : 'a'}/admin${suite}`, entetes: { 'x-essai': qui, ...(cookie && { cookie }) } });
const accepter = (qui, corps) => fetch(`http://127.0.0.1:${port}/api/admin/contrat/accepter`, { method: 'POST', headers: { 'x-essai': qui, 'content-type': 'application/json' }, body: JSON.stringify(corps) });
const affiche = async (qui) => {
  const { corps } = await page(qui, '?contrat=lire');
  return { version: /data-version="([^"]+)"/.exec(corps)?.[1], empreinte: /data-empreinte="([^"]+)"/.exec(corps)?.[1] };
};
const BON = { nom: 'Camille Essai', qualite: 'maire', lu: true, habilite: true };
const lignes = (role, commune) => withContext(pool, { role, territoire: T, commune, utilisateur: U }, (q) => q.query('SELECT commune_id FROM contrat_accepte WHERE exploitant LIKE $1', [`${process.env.EXPLOITANT_NOM},%`]).then((r) => r.rows.map((l) => l.commune_id)));

test('le contrat passe avant la console ; « continuer sans accepter » l’écarte un jour, le rappel reste', opts, async () => {
  const r = await page('A');
  assert.match(r.corps, /id="contrat-accepter"/);
  assert.doesNotMatch(r.corps, /<div role="tablist"/);
  const saut = await page('A', '?contrat=plus-tard');
  assert.equal(saut.status, 303);
  assert.match(String(saut.headers['set-cookie']), /tav_contrat_plus_tard=1; Path=\/contrat-a\/; Max-Age=86400/);
  const c = await page('A', '', 'tav_contrat_plus_tard=1');
  assert.match(c.corps, /<div role="tablist"/);
  assert.match(c.corps, /étape obligatoire avant la mise en service/);
});

test('super-admin en contrôle et intercommunalité n’engagent pas la commune', opts, async () => {
  assert.match((await page('controle')).corps, /<div role="tablist"/);
  assert.doesNotMatch((await page('controle', '?contrat=lire')).corps, /id="contrat-accepter"/);
  const vu = await affiche('A');
  assert.equal((await accepter('controle', { ...BON, ...vu })).status, 403);
  assert.equal((await accepter('T', { ...BON, ...vu })).status, 403);
  await assert.rejects(withContext(pool, { role: 'admin_territoire', territoire: T, commune: COMMUNES.A, utilisateur: U }, (q) => q.query(
    `INSERT INTO contrat_accepte (territoire_id, commune_id, version, projet, exploitant, texte, empreinte, nom, qualite, email, utilisateur_id)
     VALUES ($1, $2, '9', true, 'x', 'x', encode(sha256('x'), 'hex'), 'Camille', 'maire', 'x', $3)`, [T, COMMUNES.A, U])), { code: '42501' });
  assert.deepEqual(await lignes('super_admin', null), []);
});

test('formulaire incomplet ou texte périmé : rien n’est enregistré', opts, async () => {
  const vu = await affiche('A');
  assert.equal((await accepter('A', { ...BON, ...vu, lu: false })).status, 400);
  assert.equal((await accepter('A', { ...BON, ...vu, qualite: 'autre' })).status, 400);
  assert.equal((await accepter('A', { ...BON, ...vu, empreinte: 'autre' })).status, 409);
  assert.deepEqual(await lignes('admin_commune', COMMUNES.A), []);
});

test('accepté par A : preuve, étape, copie PDF ; B reste à faire', opts, async () => {
  const r = await accepter('A', { ...BON, ...(await affiche('A')) });
  assert.equal(r.status, 201);
  assert.deepEqual(await r.json(), { accepte: true, email: true, destinataires: ['contrat-12291@essai.invalid', 'mairie-a@essai.invalid'] });
  assert.equal(mails.length, 1);
  assert.equal(mails[0].pieces[0].contenu.subarray(0, 5).toString(), '%PDF-');
  assert.equal((await accepter('A', { ...BON, ...(await affiche('B')) })).status, 409);

  assert.match((await page('A')).corps, /<div role="tablist"/);
  assert.match((await page('A', '?contrat=lire')).corps, /Contrat accepté/);
  assert.match((await page('B')).corps, /id="contrat-accepter"/);
  assert.deepEqual(await lignes('admin_commune', COMMUNES.A), [COMMUNES.A]);
  assert.deepEqual(await lignes('admin_commune', COMMUNES.B), []);
  assert.deepEqual(await lignes('public', COMMUNES.A), []);
  const etapes = await enSuperAdmin(url, (c) => c.query(`SELECT commune_id FROM arrivee_etape WHERE etape = 'contrat' AND territoire_id = $1`, [T]).then((x) => x.rows.map((l) => l.commune_id)));
  assert.deepEqual(etapes, [COMMUNES.A]);

  const pdf = await fetch(`http://127.0.0.1:${port}/api/admin/contrat/pdf`, { headers: { 'x-essai': 'A' } });
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /^attachment/);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
});

test('la preuve ne se modifie ni ne se supprime, même par le super-admin', opts, async () => {
  for (const sql of [`UPDATE contrat_accepte SET nom = 'Autre'`, 'DELETE FROM contrat_accepte']) {
    await assert.rejects(enSuperAdmin(url, (c) => c.query(sql)), { code: '42501' }, sql);
  }
});

test('e-mail en panne : l’acceptation tient, et l’écran le dit', opts, async () => {
  panne = true;
  const r = await accepter('B', { ...BON, qualite: 'adjoint', habilitation: 'Arrêté 2026-12', ...(await affiche('B')) });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).email, false);
  assert.match((await page('B', '?contrat=accepte-sans-mail')).corps, /L’e-mail n’a pas pu partir/);
});
