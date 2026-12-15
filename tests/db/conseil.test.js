// Conseil municipal (T32, décision 0070) : la mairie tient ses élus et ses
// commissions ; l’habitant voit ceux de SA commune, jamais d’une autre (même
// territoire ou non) ; une photo exige l’accord de l’élu (en base aussi) et
// s’efface du stockage quand elle est retirée ; le RNE n’ajoute que les absents.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { FONCTION_SANS_FONCTION } from '../../lib/conseil.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(3301); const T2 = uid(3302);
const A = uid(3311); const B = uid(3312); const Z = uid(3313);
const U = uid(3391);
const M = { portrait: uid(3321), vignette: uid(3322), autre: uid(3323), autreV: uid(3324), deB: uid(3325), deBV: uid(3326) };
const HOTE = 'conseil.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
  Z: { utilisateur_id: U, role: 'admin_commune', territoire_id: T2, commune_id: Z },
};
const effaces = [];
const stockage = { urlPublique: (cle) => `https://s3.essai.invalid/${cle}`, supprimer: async (cle) => { effaces.push(cle); } };

let pool; let serveur; let port;

async function nettoyer(c) {
  for (const t of [T, T2]) {
    await c.query('DELETE FROM conseil_elu WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM conseil_commission WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM media WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM commune_fiche WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [t]);
  }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000331', 'CC Conseil', true), ($2, '999000332', 'CC Ailleurs conseil', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $4, '99331', 'Conseil A', 'conseil-a', true, 'active'),
                     ($2, $4, '99332', 'Conseil B', 'conseil-b', true, 'active'),
                     ($3, $5, '99333', 'Conseil Z', 'conseil-z', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, Z, T, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'conseil-3391@essai.invalid', 'Admin conseil') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/conseil-a/', $2, $3, 'provisoire'), ($1, '/conseil-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
    for (const [id, commune, cle] of [[M.portrait, A, 'p'], [M.vignette, A, 'v'], [M.autre, A, 'p2'], [M.autreV, A, 'v2'], [M.deB, B, 'pb'], [M.deBV, B, 'vb']]) {
      await c.query(`INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets) VALUES ($1, $2, $3, $4, 'image/webp', 10)`,
        [id, T, commune, `t/999000331/c/x/conseil/${cle}.webp`]);
    }
    // Ce que le préremplissage a lu dans le RNE (T10) pour la commune A.
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, elus, provenance) VALUES ($1, $2, $3, $4)`, [A, T, JSON.stringify([
      { nom: 'PETIT', prenom: 'Léa', fonction: 'Maire' },
      { nom: 'MARTIN', prenom: 'Jules', fonction: '1er adjoint au maire' },
      { nom: 'BERNARD', prenom: 'Ana', fonction: null },
    ]), JSON.stringify({ elus: { source: 'rne', libelle: 'Répertoire national des élus', lu_le: '2026-12-01T08:00:00Z', etat: 'a_verifier' } })]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', sourcesFiche: sourcesHorsLigne, stockage,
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
const habitant = (commune) => http(HOTE, `/${commune}/api/conseil`);
const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => http('127.0.0.1', chemin, { methode, corps, qui });

test('sans liste publiée : l’habitant voit une liste vide (rien n’est repris du RNE sans la mairie)', opts, async () => {
  const r = await habitant('conseil-a');
  assert.equal(r.status, 200);
  assert.deepEqual(r.corps.elus, []);
});

test('RNE : la mairie reprend la liste ; une 2ᵉ fois n’ajoute rien ; journalisé', opts, async () => {
  const debut = new Date();
  const d = (await admin('A', '/api/admin/conseil')).corps;
  assert.deepEqual(d.rne.a_ajouter.map((e) => e.nom), ['PETIT', 'MARTIN', 'BERNARD']);
  assert.equal(d.rne.lu_le, '2026-12-01T08:00:00Z');
  assert.deepEqual((await admin('A', '/api/admin/conseil/rne', {})).corps, { ajoutes: 3 });
  assert.deepEqual((await admin('A', '/api/admin/conseil/rne', {})).corps, { ajoutes: 0 });
  const apres = (await admin('A', '/api/admin/conseil')).corps;
  assert.deepEqual(apres.elus.map((e) => [e.nom, e.fonction, e.source]),
    [['PETIT', 'Maire', 'rne'], ['MARTIN', '1er adjoint au maire', 'rne'], ['BERNARD', FONCTION_SANS_FONCTION, 'rne']]);
  assert.deepEqual(apres.rne.a_ajouter, []);
  // B n’a pas de fiche : rien à reprendre, rien d’inventé.
  assert.deepEqual((await admin('B', '/api/admin/conseil')).corps.rne.a_ajouter, []);
  // Le journal est en ajout seul : on ne lit que ce que ce passage a écrit.
  const j = await enSuperAdmin(url, (c) => c.query(`SELECT action FROM journal_admin WHERE commune_id = $1 AND action LIKE 'conseil.%' AND le >= $2`, [A, debut]).then((x) => x.rows));
  assert.deepEqual(j.map((x) => x.action), ['conseil.rne']);
});

let lea; let ana;
test('photo : refusée sans accord, refusée si le média est d’une autre commune, acceptée sinon', opts, async () => {
  const elus = (await admin('A', '/api/admin/conseil')).corps.elus;
  lea = elus.find((e) => e.nom === 'PETIT'); ana = elus.find((e) => e.nom === 'BERNARD');
  const corps = { prenom: 'Léa', nom: 'PETIT', fonction: 'Maire', delegation: 'Finances et achats', photo_media: M.portrait, vignette_media: M.vignette };
  assert.match((await admin('A', `/api/admin/conseil/elus/${lea.id}`, corps, 'PUT')).corps.erreur, /accord/);
  assert.equal((await admin('A', `/api/admin/conseil/elus/${lea.id}`, { ...corps, photo_media: M.deB, vignette_media: M.deBV, photo_accord: true }, 'PUT')).status, 400);
  assert.equal((await admin('A', `/api/admin/conseil/elus/${lea.id}`, { ...corps, photo_accord: true }, 'PUT')).status, 200);
  // La base refuse aussi une photo sans accord (contrainte), même hors des routes.
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U },
    (q) => q.query('UPDATE conseil_elu SET photo_accord = false WHERE id = $1', [lea.id])), /conseil_elu_photo_accord/);
});

let finances;
test('commissions : membres de la commune seulement, rôles par élu', opts, async () => {
  const marc = (await admin('A', '/api/admin/conseil/elus', { prenom: 'Marc', nom: 'Durand', fonction: 'Conseiller délégué', delegation: 'Urbanisme' })).corps.id;
  const elusB = (await admin('B', '/api/admin/conseil/elus', { prenom: 'Zoé', nom: 'Roux', fonction: 'Maire' })).corps.id;
  assert.match((await admin('A', '/api/admin/conseil/commissions', { nom: 'Pirate', membres: [{ elu_id: elusB, role: 'membre' }] })).corps.erreur, /inconnu/);
  const r = await admin('A', '/api/admin/conseil/commissions', { nom: 'Finances', membres: [{ elu_id: lea.id, role: 'president' }, { elu_id: marc, role: 'membre' }] });
  assert.equal(r.status, 201);
  finances = r.corps.id;
  await admin('A', '/api/admin/conseil/commissions', { nom: 'SIVU des écoles', membres: [{ elu_id: lea.id, role: 'titulaire' }, { elu_id: ana.id, role: 'suppleant' }] });
  // B ne modifie ni ne supprime la commission de A.
  assert.equal((await admin('B', `/api/admin/conseil/commissions/${finances}`, { nom: 'Pirate', membres: [] }, 'PUT')).status, 404);
  assert.equal((await admin('B', `/api/admin/conseil/commissions/${finances}`, null, 'DELETE')).status, 404);
  assert.equal((await admin('Z', `/api/admin/conseil/elus/${lea.id}`, null, 'DELETE')).status, 404);
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: B, utilisateur: U },
    (q) => q.query(`INSERT INTO conseil_membre (commission_id, elu_id, territoire_id, commune_id, role) VALUES ($1, $2, $3, $4, 'membre')`, [finances, elusB, T, A])), /row-level security/);
});

test('habitant : sa commune seulement, ordonnée, avec photos et commissions par rôle', opts, async () => {
  const r = (await habitant('conseil-a')).corps;
  assert.deepEqual(r.elus.map((e) => e.nom), ['PETIT', 'MARTIN', 'Durand', 'BERNARD']);
  const l = r.elus[0];
  assert.equal(l.delegation, 'Finances et achats');
  assert.equal(l.vignette, 'https://s3.essai.invalid/t/999000331/c/x/conseil/v.webp');
  assert.deepEqual(l.commissions, { president: ['Finances'], titulaire: ['SIVU des écoles'] });
  assert.equal(r.elus[1].photo, null, 'sans photo : rien d’inventé');
  assert.deepEqual(r.elus[1].commissions, {});
  assert.equal(r.roles.suppleant, 'Suppléance');
  assert.ok(!('photo_accord' in l) && !('source' in l), 'ni l’accord ni la source ne sortent');
  assert.deepEqual((await habitant('conseil-b')).corps.elus.map((e) => e.nom), ['Roux']);
});

test('photo remplacée, puis élu retiré : les anciens fichiers sont effacés, ses commissions aussi', opts, async () => {
  effaces.length = 0;
  const corps = { prenom: 'Léa', nom: 'PETIT', fonction: 'Maire', photo_media: M.autre, vignette_media: M.autreV, photo_accord: true };
  assert.equal((await admin('A', `/api/admin/conseil/elus/${lea.id}`, corps, 'PUT')).status, 200);
  assert.deepEqual(effaces.sort(), ['t/999000331/c/x/conseil/p.webp', 't/999000331/c/x/conseil/v.webp']);
  effaces.length = 0;
  assert.equal((await admin('A', `/api/admin/conseil/elus/${lea.id}`, null, 'DELETE')).status, 200);
  assert.deepEqual(effaces.sort(), ['t/999000331/c/x/conseil/p2.webp', 't/999000331/c/x/conseil/v2.webp']);
  const n = await enSuperAdmin(url, (c) => c.query('SELECT count(*)::int AS n FROM media WHERE id = ANY($1)', [[M.portrait, M.vignette, M.autre, M.autreV]]).then((x) => x.rows[0].n));
  assert.equal(n, 0);
  const finance = (await admin('A', '/api/admin/conseil')).corps.commissions.find((c) => c.id === finances);
  assert.equal(finance.membres.length, 1, 'la présidence de l’élu retiré est partie avec lui');
  // Retiré du conseil, il pourrait revenir par le RNE : la mairie le voit proposé, rien n’est ajouté seul.
  assert.deepEqual((await admin('A', '/api/admin/conseil')).corps.rne.a_ajouter.map((e) => e.nom), ['PETIT']);
  assert.deepEqual((await habitant('conseil-a')).corps.elus.map((e) => e.nom), ['MARTIN', 'Durand', 'BERNARD']);
});

test('RNE relu depuis l’onglet : panne nommée (rien d’écrit), lecture réussie proposée à la mairie de B seule', opts, async () => {
  // Source hors ligne : la panne est dite, la fiche de B reste sans élus.
  const panne = (await admin('B', '/api/admin/conseil/rne/lire', {})).corps;
  assert.equal(panne.etat, 'indisponible');
  assert.match(panne.detail, /hors ligne/);
  assert.equal((await admin('B', '/api/admin/conseil')).corps.rne.lu_le, null);
  // Source qui répond : la liste devient la proposition de B, rien n’est ajouté au conseil.
  const avant = (await admin('B', '/api/admin/conseil')).corps.elus.map((e) => e.id);
  const lus = [{ nom: 'DURAND', prenom: 'Zoé', fonction: 'Maire' }];
  const autre = construireApp({
    pool, hotePlateforme: '127.0.0.1', stockage,
    sourcesFiche: { ...sourcesHorsLigne, rne: async (c) => { assert.equal(c.code_insee, '99332'); return { champs: { elus: lus } }; } },
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
  }).listen(0);
  const garde = port; port = autre.address().port;
  try {
    assert.deepEqual((await admin('B', '/api/admin/conseil/rne/lire', {})).corps, { etat: 'ok', elus: 1 });
    const d = (await admin('B', '/api/admin/conseil')).corps;
    assert.deepEqual(d.rne.a_ajouter.map((e) => e.nom), ['DURAND']);
    assert.ok(d.rne.lu_le);
    assert.deepEqual(d.elus.map((e) => e.id), avant, 'rien d’ajouté au conseil');
    // A ne voit pas la liste de B.
    assert.ok(!(await admin('A', '/api/admin/conseil')).corps.rne.a_ajouter.some((e) => e.nom === 'DURAND'));
  } finally { port = garde; autre.closeAllConnections(); autre.close(); }
});
