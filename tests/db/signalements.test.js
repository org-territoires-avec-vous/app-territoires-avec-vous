// Signalements (T14, BF-11, BF-17, BF-54) : l’habitant signale sans compte,
// les destinataires de la catégorie reçoivent un e-mail, statut ou réponse ⇒
// push à l’habitant (jamais la note interne), le jeton d’une commune ne vaut
// rien sur l’adresse d’une autre. Stockage : faux S3 local.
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

const T = uid(9901); const A = uid(9911); const B = uid(9912); const U = uid(9941);
const CAT = { A: uid(9921), B: uid(9922), ARCHIVEE: uid(9923) };
const HOTE = 'signalements.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
};
const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(100, 1)]);
const ENDPOINT = 'https://push.essai.invalid/sig-a';
const ENDPOINT_EXPIRE = 'https://push.essai.invalid/sig-expire';
const CLES = { p256dh: 'BCle-publique-essai', auth: 'auth-essai' };

const mails = []; const pushs = [];
const envoyerPush = async (a, charge) => {
  if (a.endpoint.includes('expire')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
  pushs.push({ endpoint: a.endpoint, charge });
};
let pool; let serveur; let port; let s3;

async function nettoyer(c) {
  await c.query('DELETE FROM signalement WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM signalement_categorie WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM media WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM push_abonnement WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000991', 'Signalements', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99991', 'Signal A', 'signal-a', true, 'active'), ($2, $3, '99992', 'Signal B', 'signal-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    // Une commune créée reçoit les six catégories de MAT (décision 0044) ; ce jeu les remplace par les siennes.
    const C = uid(9913);
    await c.query('SAVEPOINT commune_neuve');
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '99993', 'Signal C', 'signal-c', true, 'active')`, [C, T]);
    const { rows: mat } = await c.query('SELECT libelle, icone FROM signalement_categorie WHERE commune_id = $1 ORDER BY ordre', [C]);
    assert.deepEqual(mat.map((x) => `${x.icone} ${x.libelle}`), ['🛣️ Voirie', '💡 Éclairage', '🗑️ Propreté', '⚠️ Signalisation', '🌿 Espaces verts', '🏛️ Bâtiment']);
    await c.query('ROLLBACK TO SAVEPOINT commune_neuve');
    await c.query('DELETE FROM signalement_categorie WHERE territoire_id = $1', [T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'signalements-9941@essai.invalid', 'Admin signalements') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/signal-a/', $2, $3, 'provisoire'), ($1, '/signal-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, destinataires, ordre, actif) VALUES
                     ($1, $4, $5, 'Voirie', '{voirie-a@essai.invalid,maire-a@essai.invalid}', 1, true),
                     ($2, $4, $6, 'Éclairage', '{eclairage-b@essai.invalid}', 1, true),
                     ($3, $4, $5, 'Ancienne', '{}', 2, false)`, [CAT.A, CAT.B, CAT.ARCHIVEE, T, A, B]);
  });
  s3 = await demarrerFauxS3();
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', envoyerPush, clePush: 'cle-publique-essai',
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    stockage: creerStockage(s3.config),
    sourcesFiche: sourcesHorsLigne,
    envoyerMail: async (m) => { mails.push(m); },
    limiteSignalements: { max: 8, fenetreMs: 3600_000 },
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

function http(hote, chemin, { methode = 'GET', corps = null, qui = null, ip = null } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { host: hote };
    if (corps !== null) headers['content-type'] = 'application/json';
    if (qui) headers['x-essai'] = qui;
    if (ip) headers['x-forwarded-for'] = ip;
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
const habitant = (commune, chemin, corps = null, ip = null) => http(HOTE, `/signal-${commune}/${chemin}`, { methode: corps ? 'POST' : 'GET', corps, ip });
const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => http('127.0.0.1', chemin, { methode, corps, qui });

let jetonA; let idA;

test('catégories : seules les actives de SA commune', opts, async () => {
  const r = await habitant('a', 'api/signalements/categories');
  assert.deepEqual(r.corps.categories.map((c) => c.libelle), ['Voirie']);
});

test('l’habitant signale sans compte : photo privée, position, contact ; e-mail aux destinataires', opts, async () => {
  await habitant('a', 'api/push/abonnement', { endpoint: ENDPOINT, keys: CLES, ma_commune: false, mon_territoire: false });
  const d = await habitant('a', 'api/signalements/photo', { type: 'image/webp', taille: WEBP.length });
  assert.equal(d.status, 200);
  assert.match(d.corps.cle, /^t\/999000991\/c\/99991\/signalement\//);
  assert.equal((await fetch(d.corps.url, { method: 'PUT', headers: d.corps.en_tetes, body: WEBP })).status, 200);

  mails.length = 0;
  const r = await habitant('a', 'api/signalements', {
    categorie: CAT.A, description: 'Nid-de-poule devant l’école', photo_cle: d.corps.cle,
    latitude: 47.8, longitude: 1.78, contact: '06 00 00 00 00', endpoint: ENDPOINT,
  });
  assert.equal(r.status, 201, JSON.stringify(r.corps));
  assert.equal(r.corps.notifications, true);
  assert.match(r.corps.jeton, /^[A-Za-z0-9_-]{43}$/);
  jetonA = r.corps.jeton;

  const s = await enSuperAdmin(url, (c) => c.query(
    `SELECT s.id, s.statut, s.contact, s.suivi_jeton_hash IS NOT NULL AS hache, m.prive
       FROM signalement s JOIN media m ON m.id = s.photo_media WHERE s.commune_id = $1`, [A],
  ).then((x) => x.rows));
  assert.equal(s.length, 1);
  assert.deepEqual([s[0].statut, s[0].contact, s[0].hache, s[0].prive], ['recu', '06 00 00 00 00', true, true]);
  idA = s[0].id;
  // La photo de signalement est privée : aucune lecture anonyme.
  assert.equal((await fetch(`${s3.config.endpoint}/${s3.config.bucket}/${d.corps.cle}`)).status, 403);

  assert.equal(mails.length, 1);
  assert.equal(mails[0].a, 'voirie-a@essai.invalid, maire-a@essai.invalid');
  assert.match(mails[0].sujet, /Voirie/);
  assert.match(mails[0].texte, /Nid-de-poule[\s\S]*47\.8[\s\S]*Photo : jointe[\s\S]*06 00 00 00 00/);
});

test('signalement minimal (sans photo, position ni contact) ; refus des saisies invalides', opts, async () => {
  const r = await habitant('a', 'api/signalements', { categorie: CAT.A, description: 'Lampadaire éteint' });
  assert.equal(r.status, 201);
  assert.equal(r.corps.notifications, false);
  for (const corps of [
    { categorie: CAT.A, description: 'x'.repeat(2001) },
    { categorie: CAT.A, description: 'ok', latitude: 200, longitude: 1 },
    { categorie: CAT.A, description: 'ok', latitude: 47 },
    { categorie: 'pas-un-uuid', description: 'ok' },
  ]) assert.equal((await habitant('a', 'api/signalements', corps)).status, 400, JSON.stringify(corps));
  // Catégorie d’une autre commune, ou désactivée : inconnue ici.
  assert.equal((await habitant('a', 'api/signalements', { categorie: CAT.B, description: 'ok' })).status, 400);
  assert.equal((await habitant('a', 'api/signalements', { categorie: CAT.ARCHIVEE, description: 'ok' })).status, 400);
});

test('le jeton de suivi d’une commune est refusé sur l’adresse d’une autre', opts, async () => {
  const ici = await habitant('a', 'api/signalements/suivi', { jeton: jetonA });
  assert.equal(ici.status, 200);
  assert.deepEqual([ici.corps.statut, ici.corps.categorie, ici.corps.reponses], ['recu', 'Voirie', []]);
  assert.equal((await habitant('b', 'api/signalements/suivi', { jeton: jetonA })).status, 404);
  assert.equal((await habitant('a', 'api/signalements/suivi', { jeton: 'jeton-invente-0123456789abcdef' })).status, 404);
});

test('statut et réponse ⇒ push à l’habitant ; la note interne n’est jamais envoyée', opts, async () => {
  pushs.length = 0;
  const NOTE = 'Note interne : voir avec l’entreprise X';
  const n = await admin('A', `/api/admin/signalements/${idA}/evenement`, { note_interne: NOTE });
  assert.equal(n.status, 200);
  assert.equal(n.corps.notification.envoye, false);
  assert.equal(pushs.length, 0, 'une note interne seule ne notifie pas');

  const r = await admin('A', `/api/admin/signalements/${idA}/evenement`, { statut: 'en_cours', reponse: 'Intervention prévue lundi.', note_interne: NOTE });
  assert.equal(r.status, 200);
  assert.equal(r.corps.notification.envoye, true);
  assert.equal(pushs.length, 1);
  assert.equal(pushs[0].endpoint, ENDPOINT);
  assert.doesNotMatch(JSON.stringify(pushs[0].charge), /Note interne|entreprise X/);
  assert.match(pushs[0].charge.corps, /Intervention prévue lundi/);

  const suivi = await habitant('a', 'api/signalements/suivi', { jeton: jetonA });
  assert.equal(suivi.corps.statut, 'en_cours');
  assert.deepEqual(suivi.corps.reponses.map((x) => x.texte), ['Intervention prévue lundi.']);
  assert.doesNotMatch(JSON.stringify(suivi.corps), /Note interne|entreprise X/);

  // La mairie, elle, voit tout l’historique.
  const detail = await admin('A', `/api/admin/signalements/${idA}`);
  assert.equal(detail.corps.evenements.filter((e) => e.note_interne === NOTE).length, 2);

  const clos = await admin('A', `/api/admin/signalements/${idA}/evenement`, { statut: 'resolu' });
  assert.equal(clos.corps.statut, 'resolu');
  assert.ok(await enSuperAdmin(url, (c) => c.query('SELECT clos_le FROM signalement WHERE id = $1', [idA]).then((x) => x.rows[0].clos_le)));
  assert.equal((await admin('A', `/api/admin/signalements/${idA}/evenement`, {})).status, 400);
  assert.equal((await admin('A', `/api/admin/signalements/${idA}/evenement`, { statut: 'invente' })).status, 400);
});

test('abonnement expiré : mis en échec, jamais supprimé', opts, async () => {
  await habitant('a', 'api/push/abonnement', { endpoint: ENDPOINT_EXPIRE, keys: CLES, ma_commune: false, mon_territoire: false });
  const r = await habitant('a', 'api/signalements', { categorie: CAT.A, description: 'Banc cassé', endpoint: ENDPOINT_EXPIRE });
  const { rows: [s] } = await enSuperAdmin(url, (c) => c.query(`SELECT id FROM signalement WHERE description = 'Banc cassé' AND commune_id = $1`, [A]));
  const e = await admin('A', `/api/admin/signalements/${s.id}/evenement`, { reponse: 'Vu.' });
  assert.equal(r.status, 201);
  assert.equal(e.corps.notification.motif, 'abonnement expiré');
  const ab = await enSuperAdmin(url, (c) => c.query('SELECT echec_le FROM push_abonnement WHERE endpoint = $1', [ENDPOINT_EXPIRE]).then((x) => x.rows));
  assert.equal(ab.length, 1);
  assert.ok(ab[0].echec_le);
});

test('cloisonnement : B ne voit ni ne traite les signalements de A', opts, async () => {
  assert.equal((await admin('B', `/api/admin/signalements/${idA}`)).status, 404);
  assert.equal((await admin('B', `/api/admin/signalements/${idA}/evenement`, { statut: 'rejete' })).status, 404);
  const liste = await admin('B', '/api/admin/signalements');
  assert.deepEqual(liste.corps.signalements, []);
  assert.ok((await admin('A', '/api/admin/signalements')).corps.signalements.length >= 3);
  // Un endpoint rattaché à A ne sert pas à un signalement de B.
  const r = await habitant('b', 'api/signalements', { categorie: CAT.B, description: 'Essai', endpoint: ENDPOINT });
  assert.equal(r.corps.notifications, false);
});

test('catégories : la mairie les gère, une catégorie se désactive sans disparaître', opts, async () => {
  const r = await admin('B', '/api/admin/categories-signalement', { categories: [
    { libelle: 'Propreté', destinataires: ['proprete-b@essai.invalid'] },
    { id: CAT.B, libelle: 'Éclairage public', destinataires: ['eclairage-b@essai.invalid'], actif: false },
  ] }, 'PUT');
  assert.equal(r.status, 200);
  assert.deepEqual(r.corps.categories.map((c) => [c.libelle, c.actif]), [['Propreté', true], ['Éclairage public', false]]);
  assert.deepEqual((await habitant('b', 'api/signalements/categories')).corps.categories.map((c) => c.libelle), ['Propreté']);
  // A ne modifie pas une catégorie de B.
  assert.equal((await admin('A', '/api/admin/categories-signalement', { categories: [{ id: CAT.B, libelle: 'Piratée' }] }, 'PUT')).status, 404);
  assert.equal((await admin('B', '/api/admin/categories-signalement', { categories: [{ libelle: 'X', destinataires: ['pas-un-email'] }] }, 'PUT')).status, 400);
});

test('limite de débit : trop de signalements anonymes ⇒ 429', opts, async () => {
  let dernier;
  for (let i = 0; i < 9; i += 1) dernier = await habitant('a', 'api/signalements', { categorie: CAT.A, description: `Rafale ${i}` }, '198.51.100.7');
  assert.equal(dernier.status, 429);
});
