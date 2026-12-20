// Signaler partout sur le territoire (décision 0056, T24) : depuis l’application
// de A, un signalement pour B arrive chez B (RLS inchangée : A ne le voit pas),
// la commune d’origine est gardée, le suivi vaut sur A et B et nulle part
// ailleurs, le push part sur l’abonnement de A. Refus : autre territoire,
// commune non servie, catégorie d’une autre commune. La commune d’un point
// vient du serveur (fausse source : aucun appel réseau).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { creerStockage } from '../../lib/s3.js';
import { demarrerFauxS3 } from '../fixtures/faux-s3.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(9851); const T2 = uid(9852);
const A = uid(9861); const B = uid(9862); const N = uid(9863); const Z = uid(9864); const U = uid(9891);
const CAT = { A: uid(9871), B: uid(9872), Z: uid(9874), N: uid(9873) };
const HOTE = 'partout.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
};
const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(100, 1)]);
const ENDPOINT = 'https://push.essai.invalid/partout-a';
const CLES = { p256dh: 'BCle-publique-essai', auth: 'auth-essai' };

// Fausse geo.api.gouv.fr : un point par cas.
const POINTS = {
  '47.1,1.1': { code_insee: '99862', nom: 'Partout B' },
  '47.2,1.2': { code_insee: '99863', nom: 'Partout N' },
  '47.3,1.3': { code_insee: '99864', nom: 'Ailleurs Z' },
  '47.4,1.4': null,
};
const appelsGeo = [];
async function trouverCommune(lat, lon) {
  appelsGeo.push([lat, lon]);
  const k = `${lat},${lon}`;
  if (!(k in POINTS)) throw new Error('panne simulée');
  return POINTS[k];
}

const mails = []; const pushs = [];
const envoyerPush = async (a, charge) => { pushs.push({ endpoint: a.endpoint, charge }); };
let pool; let serveur; let port; let s3;

async function nettoyer(c) {
  for (const t of [T, T2]) {
    await c.query('DELETE FROM signalement WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM signalement_categorie WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM media WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM push_abonnement WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM commune_fiche WHERE territoire_id = $1', [t]);
  }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000985', 'Partout', true), ($2, '999000986', 'Ailleurs', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $5, '99861', 'Partout A', 'partout-a', true, 'active'),
                     ($2, $5, '99862', 'Partout B', 'partout-b', true, 'active'),
                     ($3, $5, '99863', 'Partout N', 'partout-n', true, 'importee'),
                     ($4, $6, '99864', 'Ailleurs Z', 'ailleurs-z', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, N, Z, T, T2]);
    await c.query('DELETE FROM signalement_categorie WHERE territoire_id = ANY($1)', [[T, T2]]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'partout-9891@essai.invalid', 'Admin partout') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/partout-a/', $2, $3, 'provisoire'), ($1, '/partout-b/', $2, $4, 'provisoire'),
                     ($1, '/ailleurs-z/', $5, $6, 'provisoire')`, [HOTE, T, A, B, T2, Z]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, destinataires, ordre) VALUES
                     ($1, $5, $6, 'Voirie', '{voirie-a@essai.invalid}', 1),
                     ($2, $5, $7, 'Voirie', '{voirie-b@essai.invalid}', 1),
                     ($3, $5, $8, 'Voirie', '{voirie-n@essai.invalid}', 1),
                     ($4, $9, $10, 'Voirie', '{voirie-z@essai.invalid}', 1)`, [CAT.A, CAT.B, CAT.N, CAT.Z, T, A, B, N, T2, Z]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, telephone, email) VALUES ($1, $2, '02 00 00 00 00', 'mairie-n@essai.invalid')`, [N, T]);
  });
  s3 = await demarrerFauxS3();
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', envoyerPush, clePush: 'cle-publique-essai',
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    stockage: creerStockage(s3.config), sourcesFiche: sourcesHorsLigne,
    envoyerMail: async (m) => { mails.push(m); }, trouverCommune,
  }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await s3?.fermer();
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
const habitant = (commune, chemin, corps = null) => http(HOTE, `/${commune}/${chemin}`, { methode: corps ? 'POST' : 'GET', corps });
const admin = (qui, chemin, corps = null) => http('127.0.0.1', chemin, { methode: corps ? 'POST' : 'GET', corps, qui });
const enBase = (sql, p) => enSuperAdmin(url, (c) => c.query(sql, p).then((x) => x.rows));

let jeton; let idB;

test('commune du point : servie, non servie (contact de sa mairie), hors territoire, aucune, panne', opts, async () => {
  const point = (lat, lon) => habitant('partout-a', `api/signalements/commune?lat=${lat}&lon=${lon}`);
  assert.deepEqual((await point(47.1, 1.1)).corps, { trouvee: true, territoire: true, servie: true, id: B, nom: 'Partout B' });
  assert.deepEqual((await point(47.2, 1.2)).corps,
    { trouvee: true, territoire: true, servie: false, nom: 'Partout N', telephone: '02 00 00 00 00', email: 'mairie-n@essai.invalid' });
  // Une commune d’un autre territoire ne livre que le nom que la source a donné, rien de sa base.
  assert.deepEqual((await point(47.3, 1.3)).corps, { trouvee: true, territoire: false, nom: 'Ailleurs Z' });
  assert.deepEqual((await point(47.4, 1.4)).corps, { trouvee: false });
  const panne = await point(47.9, 1.9);
  assert.equal(panne.status, 503);
  assert.equal((await point('abc', 1)).status, 400);
  assert.equal((await point(200, 1)).status, 400);
});

test('catégories de la commune cible ; refus hors territoire et commune non servie', opts, async () => {
  const b = await habitant('partout-a', `api/signalements/categories?commune=${B}`);
  assert.deepEqual(b.corps.categories.map((c) => c.id), [CAT.B]);
  for (const c of [N, Z, 'pas-un-uuid']) {
    assert.equal((await habitant('partout-a', `api/signalements/categories?commune=${c}`)).status, 400, c);
  }
});

test('depuis l’application de A, un signalement pour B arrive chez B, avec la commune d’origine', opts, async () => {
  await habitant('partout-a', 'api/push/abonnement', { endpoint: ENDPOINT, keys: CLES, ma_commune: false, mon_territoire: false });
  const d = await habitant('partout-a', 'api/signalements/photo', { type: 'image/webp', taille: WEBP.length, commune: B });
  assert.equal(d.status, 200);
  // La photo est rangée sous la commune du LIEU.
  assert.match(d.corps.cle, /^t\/999000985\/c\/99862\/signalement\//);
  assert.equal((await fetch(d.corps.url, { method: 'PUT', headers: d.corps.en_tetes, body: WEBP })).status, 200);

  mails.length = 0;
  const r = await habitant('partout-a', 'api/signalements', {
    commune: B, categorie: CAT.B, description: 'Trou dans la chaussée', photo_cle: d.corps.cle, latitude: 47.1, longitude: 1.1, endpoint: ENDPOINT,
  });
  assert.equal(r.status, 201, JSON.stringify(r.corps));
  assert.equal(r.corps.notifications, true);
  assert.equal(r.corps.commune, B);
  jeton = r.corps.jeton;

  const [s] = await enBase(`SELECT s.id, s.commune_id, s.commune_origine_id, m.commune_id AS photo_commune
                              FROM signalement s JOIN media m ON m.id = s.photo_media WHERE s.description = 'Trou dans la chaussée'`);
  assert.deepEqual([s.commune_id, s.commune_origine_id, s.photo_commune], [B, A, B]);
  idB = s.id;
  // E-mail aux destinataires de B, qui disent d’où il vient.
  assert.equal(mails.length, 1);
  assert.equal(mails[0].a, 'voirie-b@essai.invalid');
  assert.match(mails[0].texte, /Nouveau signalement à Partout B\nEnvoyé depuis l’application de Partout A\./);
});

test('refus : catégorie d’une autre commune, commune non servie, autre territoire — rien n’est écrit', opts, async () => {
  const avant = (await enBase('SELECT count(*)::int AS n FROM signalement WHERE territoire_id = ANY($1)', [[T, T2]]))[0].n;
  for (const corps of [
    { commune: B, categorie: CAT.A, description: 'catégorie de A envoyée à B' },
    { categorie: CAT.B, description: 'catégorie de B sans commune' },
    { commune: N, categorie: CAT.N, description: 'commune non servie' },
    { commune: Z, categorie: CAT.Z, description: 'autre territoire' },
    { commune: 'pas-un-uuid', categorie: CAT.B, description: 'commune invalide' },
  ]) assert.equal((await habitant('partout-a', 'api/signalements', corps)).status, 400, corps.description);
  const apres = (await enBase('SELECT count(*)::int AS n FROM signalement WHERE territoire_id = ANY($1)', [[T, T2]]))[0].n;
  assert.equal(apres, avant);
});

test('cloisonnement : B voit et traite le signalement, A ne le voit pas', opts, async () => {
  const listeB = await admin('B', '/api/admin/signalements');
  const ligne = listeB.corps.signalements.find((x) => x.id === idB);
  assert.equal(ligne?.origine, 'Partout A');
  assert.equal((await admin('B', `/api/admin/signalements/${idB}`)).corps.origine, 'Partout A');
  assert.equal((await admin('A', `/api/admin/signalements/${idB}`)).status, 404);
  assert.equal((await admin('A', '/api/admin/signalements')).corps.signalements.some((x) => x.id === idB), false);
  assert.equal((await admin('A', `/api/admin/signalements/${idB}/evenement`, { statut: 'rejete' })).status, 404);
  const tableau = await admin('B', '/api/admin/tableau');
  assert.equal(tableau.corps.signalements.autres_communes, 1);
});

test('suivi depuis A et B, refusé ailleurs ; réponse de B ⇒ push sur l’abonnement de A, sans la note interne', opts, async () => {
  for (const c of ['partout-a', 'partout-b']) {
    const s = await habitant(c, 'api/signalements/suivi', { jeton });
    assert.equal(s.status, 200, c);
    assert.deepEqual([s.corps.commune, s.corps.categorie, s.corps.statut], ['Partout B', 'Voirie', 'recu']);
  }
  assert.equal((await habitant('ailleurs-z', 'api/signalements/suivi', { jeton })).status, 404);

  pushs.length = 0;
  const r = await admin('B', `/api/admin/signalements/${idB}/evenement`, { statut: 'en_cours', reponse: 'Réparation jeudi.', note_interne: 'Note interne B' });
  assert.equal(r.status, 200);
  assert.equal(r.corps.notification.envoye, true);
  assert.deepEqual(pushs.map((p) => p.endpoint), [ENDPOINT]);
  assert.doesNotMatch(JSON.stringify(pushs[0].charge), /Note interne/);
  const s = await habitant('partout-a', 'api/signalements/suivi', { jeton });
  assert.deepEqual(s.corps.reponses.map((x) => x.texte), ['Réparation jeudi.']);
  assert.doesNotMatch(JSON.stringify(s.corps), /Note interne/);
});

test('sans commune : comportement de toujours (commune de l’adresse, origine = elle-même)', opts, async () => {
  const r = await habitant('partout-a', 'api/signalements', { categorie: CAT.A, description: 'Chez soi' });
  assert.equal(r.status, 201);
  const [s] = await enBase(`SELECT commune_id, commune_origine_id FROM signalement WHERE description = 'Chez soi'`);
  assert.deepEqual([s.commune_id, s.commune_origine_id], [A, A]);
  assert.equal((await admin('A', '/api/admin/signalements')).corps.signalements.find((x) => x.description === 'Chez soi').origine, null);
});

test('base : l’origine est du même territoire, l’abonnement est celui de la commune d’origine', opts, async () => {
  // FK composite (commune_origine_id, territoire_id) : une origine d’un autre territoire est refusée.
  await assert.rejects(enBase('UPDATE signalement SET commune_origine_id = $1 WHERE id = $2', [Z, idB]), /signalement_origine_fkey/);
  const [ab] = await enBase('SELECT id FROM push_abonnement WHERE endpoint = $1', [ENDPOINT]);
  // L’abonnement de A ne peut pas être rattaché comme s’il était de B.
  await assert.rejects(enBase('UPDATE signalement SET commune_origine_id = $1, push_abonnement = $2 WHERE id = $3', [B, ab.id, idB]),
    /signalement_push_abonnement_origine_fkey/);
});
