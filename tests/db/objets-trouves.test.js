// Objets trouvés (décision 0091) : la mairie saisit et marque « rendu » ;
// l’habitant ne voit que ceux de sa commune, pas encore rendus.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { ajouterJours, dateParis } from '../../lib/marches.js';
import { appeler } from './http.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(3701); const A = uid(3711); const B = uid(3712); const U = uid(3791);
const HOTE = 'objets.essai.invalid';
const ADMINS = Object.fromEntries([['A', A], ['B', B]].map(([k, c]) => [k, { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: c }]));
let pool; let serveur; let port;
const effaces = [];
const stockage = { urlPublique: (cle) => `https://s3.essai.invalid/${cle}`, supprimer: async (cle) => { effaces.push(cle); } };
const P = { une: uid(3751), deux: uid(3752), logo: uid(3753), deB: uid(3754) };
const cle = (k) => `t/999003701/c/${k === 'deB' ? '99372' : '99371'}/${k === 'logo' ? 'identite' : 'objet'}/${P[k]}.jpg`;

const nettoyer = async (c) => {
  await c.query('DELETE FROM objet_trouve WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM media WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
};
before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999003701', 'CC Objets', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99371', 'Objets A', 'objets-a', true, 'active'), ($2, $3, '99372', 'Objets B', 'objets-b', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'objets-3791@essai.invalid', 'Admin objets') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ($1, '/objets-a/', $2, $3, 'provisoire'), ($1, '/objets-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
    for (const k of Object.keys(P)) {
      await c.query(`INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive) VALUES ($1, $2, $3, $4, 'image/jpeg', 10, false)`, [P[k], T, k === 'deB' ? B : A, cle(k)]);
    }
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, stockage, hotePlateforme: '127.0.0.1', authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null, sourcesFiche: sourcesHorsLigne, envoyerMail: async () => {} }).listen(0);
  port = serveur.address().port;
});
after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections(); serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

const admin = (qui, methode, corps, id = '') => fetch(`http://127.0.0.1:${port}/api/admin/objets-trouves${id && `/${id}`}`, {
  method: methode, headers: { 'x-essai': qui, 'content-type': 'application/json' }, ...(corps && { body: JSON.stringify(corps) }),
});
const vus = async (slug) => JSON.parse((await appeler(port, { hote: HOTE, chemin: `/${slug}/api/objets-trouves` })).corps).objets;

test('saisi, vu dans sa commune seule, rendu puis remis ; B ne modifie pas l’objet de A', opts, async () => {
  const cles = { nom: 'Trousseau de clés', lieu: 'Place de l’église', trouve_le: '2026-01-05' };
  const r = await admin('A', 'POST', cles);
  assert.equal(r.status, 201);
  const { id } = await r.json();
  assert.equal((await admin('A', 'POST', { nom: 'Vélo d’enfant', trouve_le: '2026-02-01' })).status, 201);
  assert.deepEqual((await vus('objets-a')).map((o) => [o.nom, o.lieu, o.trouve_le]), [['Vélo d’enfant', null, '2026-02-01'], ['Trousseau de clés', 'Place de l’église', '2026-01-05']]);
  assert.deepEqual(await vus('objets-b'), []);
  assert.deepEqual((await (await admin('B', 'GET')).json()).objets, []);
  assert.equal((await admin('B', 'PUT', { ...cles, rendu: true }, id)).status, 404);
  // Écriture directe sous le contexte de B : la RLS ne trouve aucune ligne.
  const n = await withContext(pool, { role: 'admin_commune', territoire: T, commune: B, utilisateur: U }, (q) => q.query('UPDATE objet_trouve SET rendu = true WHERE id = $1', [id]).then((x) => x.rowCount));
  assert.equal(n, 0);
  assert.equal((await admin('A', 'PUT', { ...cles, rendu: true }, id)).status, 200);
  assert.deepEqual((await vus('objets-a')).map((o) => o.nom), ['Vélo d’enfant']);
  assert.equal((await admin('A', 'PUT', { ...cles, rendu: false }, id)).status, 200);
  assert.equal((await vus('objets-a')).length, 2);
  const actions = await enSuperAdmin(url, (c) => c.query('SELECT action FROM journal_admin WHERE cible = $1', [id]).then((x) => x.rows.map((l) => l.action).sort()));
  assert.deepEqual(actions, ['objet.creer', 'objet.modifier', 'objet.rendre']);
});

test('saisie refusée : sans nom, date absente, impossible ou à venir', opts, async () => {
  for (const corps of [{ nom: ' ', trouve_le: '2026-01-05' }, { nom: 'Clés' }, { nom: 'Clés', trouve_le: '2026-02-30' },
    { nom: 'Clés', trouve_le: ajouterJours(dateParis(), 1) }, { nom: 'x'.repeat(121), trouve_le: '2026-01-05' }]) {
    assert.equal((await admin('A', 'POST', corps)).status, 400, JSON.stringify(corps).slice(0, 60));
  }
});

test('photo : de la commune et pour cet usage seulement ; gardée si non dite ; effacée une fois remplacée ou l’objet rendu', opts, async () => {
  const base = { nom: 'Parapluie', lieu: null, trouve_le: '2026-03-01' };
  for (const photo_media of [P.deB, P.logo, uid(3799), 'x']) {
    assert.equal((await admin('A', 'POST', { ...base, photo_media })).status, 400, String(photo_media));
  }
  const { id } = await (await admin('A', 'POST', { ...base, photo_media: P.une })).json();
  assert.equal((await admin('A', 'POST', { ...base, photo_media: P.une })).status, 400, 'une photo ne sert qu’à un objet');
  const photo = async () => (await vus('objets-a')).find((o) => o.id === id)?.photo;
  assert.equal(await photo(), `https://s3.essai.invalid/${cle('une')}`);
  assert.equal((await admin('A', 'PUT', { ...base, nom: 'Parapluie bleu' }, id)).status, 200);
  assert.equal(await photo(), `https://s3.essai.invalid/${cle('une')}`, 'gardée');
  assert.deepEqual(effaces, []);
  assert.equal((await admin('A', 'PUT', { ...base, photo_media: P.deux }, id)).status, 200);
  assert.deepEqual(effaces, [cle('une')]);
  // La base refuse une photo sur un objet rendu, même hors des routes.
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U }, (q) => q.query('UPDATE objet_trouve SET rendu = true WHERE id = $1', [id])), /objet_trouve_photo_rendu/);
  assert.equal((await admin('A', 'PUT', { ...base, rendu: true, photo_media: P.deux }, id)).status, 200);
  assert.deepEqual(effaces, [cle('une'), cle('deux')]);
  assert.equal((await admin('A', 'PUT', { ...base, rendu: false }, id)).status, 200);
  assert.equal(await photo(), null, 'remis dans la liste : sans photo');
});
