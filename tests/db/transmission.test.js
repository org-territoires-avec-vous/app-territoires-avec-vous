// Transmission d’un signalement à l’intercommunalité (T25, décision 0056) :
// l’adresse est réglée par l’intercommunalité seule ; sans elle, la mairie ne
// transmet pas ; l’e-mail porte la photo EN PIÈCE JOINTE et ni le contact ni le
// jeton de l’habitant ; un échec d’envoi ne marque rien ; une 2ᵉ transmission
// se confirme ; une mairie ne transmet que ses signalements ; l’habitant est
// prévenu par push ; l’intercommunalité ne lit aucun signalement par ce biais.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { creerStockage } from '../../lib/s3.js';
import { demarrerFauxS3 } from '../fixtures/faux-s3.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(9401); const T2 = uid(9402);
const A = uid(9411); const B = uid(9412); const Z = uid(9413);
const CAT = { A: uid(9421), B: uid(9422), Z: uid(9423) };
const U = uid(9441);
const HOTE = 'transmission.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
  Z: { utilisateur_id: U, role: 'admin_commune', territoire_id: T2, commune_id: Z },
  T: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
  T2: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T2, commune_id: null },
};
const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(100, 7)]);
const ENDPOINT = 'https://push.essai.invalid/transmission-a';
const CLES = { p256dh: 'BCle-publique-essai', auth: 'auth-essai' };
const CONTACT = 'habitant-9441@essai.invalid';

const mails = []; const pushs = [];
let panneMail = false;
const envoyerMail = async (m) => { if (panneMail) throw new Error('SMTP indisponible'); mails.push(m); };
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
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000940', 'CC Transmission', true), ($2, '999000941', 'CC Ailleurs', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await c.query('UPDATE territoire SET email_signalements = NULL WHERE id = ANY($1)', [[T, T2]]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $4, '99941', 'Trans A', 'trans-a', true, 'active'),
                     ($2, $4, '99942', 'Trans B', 'trans-b', true, 'active'),
                     ($3, $5, '99943', 'Trans Z', 'trans-z', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, Z, T, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'transmission-9441@essai.invalid', 'Admin transmission') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/trans-a/', $2, $3, 'provisoire'), ($1, '/trans-b/', $2, $4, 'provisoire'), ($1, '/trans-z/', $5, $6, 'provisoire')`,
    [HOTE, T, A, B, T2, Z]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, destinataires, ordre) VALUES
                     ($1, $4, $5, 'Voirie', '{voirie-a@essai.invalid}', 1),
                     ($2, $4, $6, 'Voirie', '{voirie-b@essai.invalid}', 1),
                     ($3, $7, $8, 'Voirie', '{voirie-z@essai.invalid}', 1)`, [CAT.A, CAT.B, CAT.Z, T, A, B, T2, Z]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, telephone, email) VALUES ($1, $2, '02 00 00 00 41', 'mairie-a@essai.invalid')`, [A, T]);
  });
  s3 = await demarrerFauxS3();
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', envoyerPush, clePush: 'cle-publique-essai',
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    stockage: creerStockage(s3.config), sourcesFiche: sourcesHorsLigne, envoyerMail,
  }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await s3?.fermer();
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query('UPDATE territoire SET email_signalements = NULL WHERE id = ANY($1)', [[T, T2]]);
  });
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
const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => http('127.0.0.1', chemin, { methode, corps, qui });
const enBase = (sql, p) => enSuperAdmin(url, (c) => c.query(sql, p).then((x) => x.rows));
const transmettre = (qui, id, corps = {}) => admin(qui, `/api/admin/signalements/${id}/transmettre`, corps);

let idA; let jeton;

test('un signalement de A, avec photo, contact et abonnement', opts, async () => {
  await habitant('trans-a', 'api/push/abonnement', { endpoint: ENDPOINT, keys: CLES, ma_commune: false, mon_territoire: false });
  const d = await habitant('trans-a', 'api/signalements/photo', { type: 'image/webp', taille: WEBP.length });
  assert.equal(d.status, 200);
  assert.equal((await fetch(d.corps.url, { method: 'PUT', headers: d.corps.en_tetes, body: WEBP })).status, 200);
  const r = await habitant('trans-a', 'api/signalements', {
    categorie: CAT.A, description: 'Nid-de-poule sur la route intercommunale', photo_cle: d.corps.cle,
    latitude: 47.5, longitude: 1.5, contact: CONTACT, endpoint: ENDPOINT,
  });
  assert.equal(r.status, 201, JSON.stringify(r.corps));
  jeton = r.corps.jeton;
  idA = (await enBase(`SELECT id FROM signalement WHERE territoire_id = $1 AND commune_id = $2`, [T, A]))[0].id;
});

test('sans adresse de l’intercommunalité : 409, rien n’est envoyé ni marqué', opts, async () => {
  const liste = await admin('A', '/api/admin/signalements');
  assert.deepEqual(liste.corps.intercommunalite, { nom: 'CC Transmission', email: null });
  mails.length = 0;
  const r = await transmettre('A', idA);
  assert.equal(r.status, 409);
  assert.equal(r.corps.erreur, 'L’intercommunalité n’a pas indiqué d’adresse');
  assert.equal(mails.length, 0);
  assert.equal((await enBase('SELECT count(*)::int AS n FROM signalement_evenement WHERE signalement_id = $1', [idA]))[0].n, 0);
});

test('adresse : réglée par l’intercommunalité seule, sur son territoire ; refusée aux mairies ; validée', opts, async () => {
  assert.equal((await admin('A', '/api/admin/territoire/email-signalements', { email: 'pirate@essai.invalid' }, 'PUT')).status, 403);
  assert.equal((await admin('T', '/api/admin/territoire/email-signalements', { email: 'pas une adresse' }, 'PUT')).status, 400);
  const r = await admin('T', '/api/admin/territoire/email-signalements', { email: ' Signalements@CC-Transmission.essai.invalid ' }, 'PUT');
  assert.equal(r.status, 200);
  assert.equal(r.corps.email, 'signalements@cc-transmission.essai.invalid');
  assert.equal((await admin('T', '/api/admin/territoire/email-signalements')).corps.email, 'signalements@cc-transmission.essai.invalid');
  // L’autre intercommunalité ne voit ni ne touche cette adresse.
  assert.equal((await admin('T2', '/api/admin/territoire/email-signalements')).corps.email, null);
  const [t] = await enBase('SELECT email_signalements FROM territoire WHERE id = $1', [T]);
  assert.equal(t.email_signalements, 'signalements@cc-transmission.essai.invalid');
  const [j] = await enBase(`SELECT detail FROM journal_admin WHERE territoire_id = $1 AND action = 'territoire.email_signalements' ORDER BY le DESC LIMIT 1`, [T]);
  assert.deepEqual(j.detail, { email: 'signalements@cc-transmission.essai.invalid' });
  // En base : la fonction d’entrée ne règle rien pour une mairie ; une autre
  // intercommunalité ne règle que la sienne.
  const regler = (ctx, email) => withContext(pool, ctx, (q) => q.query('SELECT app.regler_email_signalements($1) AS ok', [email]).then((y) => y.rows[0].ok));
  assert.equal(await regler({ role: 'admin_commune', territoire: T, commune: A }, 'pirate@essai.invalid'), null);
  assert.equal(await regler({ role: 'admin_territoire', territoire: T2 }, 'ailleurs@essai.invalid'), true);
  assert.equal((await enBase('SELECT email_signalements FROM territoire WHERE id = $1', [T2]))[0].email_signalements, 'ailleurs@essai.invalid');
  await regler({ role: 'admin_territoire', territoire: T2 }, '');
  assert.equal((await enBase('SELECT email_signalements FROM territoire WHERE id = $1', [T2]))[0].email_signalements, null);
  assert.equal((await enBase('SELECT email_signalements FROM territoire WHERE id = $1', [T]))[0].email_signalements, 'signalements@cc-transmission.essai.invalid');
  // L’adresse est contrôlée par la table elle-même.
  await assert.rejects(enBase(`UPDATE territoire SET email_signalements = 'x' WHERE id = $1`, [T]), /check/i);
});

test('cloisonnement : une mairie ne transmet que ses signalements', opts, async () => {
  mails.length = 0;
  assert.equal((await transmettre('B', idA)).status, 404);
  assert.equal((await transmettre('Z', idA)).status, 404);
  assert.equal((await transmettre('T', idA)).status, 403);
  assert.equal(mails.length, 0);
});

test('échec d’envoi : erreur rendue, rien n’est marqué', opts, async () => {
  panneMail = true;
  try {
    const r = await transmettre('A', idA);
    assert.equal(r.status, 502);
    assert.match(r.corps.erreur, /SMTP indisponible/);
  } finally { panneMail = false; }
  const [s] = await enBase('SELECT statut FROM signalement WHERE id = $1', [idA]);
  assert.equal(s.statut, 'recu');
  assert.equal((await enBase('SELECT count(*)::int AS n FROM signalement_evenement WHERE signalement_id = $1', [idA]))[0].n, 0);
});

test('transmission : e-mail avec photo jointe, sans contact ni jeton ; événement, statut, journal, push', opts, async () => {
  mails.length = 0; pushs.length = 0;
  const r = await transmettre('A', idA, { message: 'Route de compétence communautaire.' });
  assert.equal(r.status, 200, JSON.stringify(r.corps));
  assert.equal(r.corps.transmis_a, 'signalements@cc-transmission.essai.invalid');
  assert.equal(mails.length, 1);
  const m = mails[0];
  assert.equal(m.a, 'signalements@cc-transmission.essai.invalid');
  assert.match(m.sujet, /Trans A : Voirie/);
  for (const attendu of [/Commune : Trans A/, /Catégorie : Voirie/, /Nid-de-poule sur la route intercommunale/, /Position : 47\.5, 1\.5/,
    /geoportail\.gouv\.fr\/carte\?c=1\.5,47\.5/, /Photo : en pièce jointe\./, /Message de la mairie : Route de compétence communautaire\./,
    /mairie-a@essai\.invalid/]) assert.match(m.texte, attendu);
  // Ni le contact de l’habitant, ni son jeton, ni l’identifiant de l’abonnement.
  const tout = JSON.stringify({ ...m, pieces: m.pieces.map((p) => ({ ...p, contenu: p.contenu.toString('base64') })) });
  assert.doesNotMatch(tout, new RegExp(CONTACT.replace(/\./g, '\\.')));
  assert.equal(tout.includes(jeton), false);
  assert.doesNotMatch(tout, /push\.essai\.invalid/);
  // La photo est jointe, octet pour octet — pas un lien.
  assert.equal(m.pieces.length, 1);
  assert.equal(m.pieces[0].type, 'image/webp');
  assert.match(m.pieces[0].nom, /^signalement-\d{4}-\d{2}-\d{2}\.webp$/);
  assert.ok(m.pieces[0].contenu.equals(WEBP));
  assert.doesNotMatch(m.texte, /X-Amz-Signature/);

  const [s] = await enBase('SELECT statut FROM signalement WHERE id = $1', [idA]);
  assert.equal(s.statut, 'en_cours');
  const ev = await enBase('SELECT statut, reponse, note_interne, transmis_a, auteur_id FROM signalement_evenement WHERE signalement_id = $1', [idA]);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].transmis_a, 'signalements@cc-transmission.essai.invalid');
  assert.equal(ev[0].reponse, 'Votre signalement relève de CC Transmission : nous le lui avons transmis.');
  assert.equal(ev[0].auteur_id, U);
  const [j] = await enBase(`SELECT count(*)::int AS n FROM journal_admin WHERE commune_id = $1 AND action = 'signalement.transmettre' AND cible = $2`, [A, idA]);
  assert.equal(j.n, 1);
  // L’habitant est prévenu ; la réponse publique, pas le message à l’intercommunalité.
  assert.deepEqual(pushs.map((p) => p.endpoint), [ENDPOINT]);
  assert.doesNotMatch(JSON.stringify(pushs[0].charge), /compétence communautaire/);
  const suivi = await habitant('trans-a', 'api/signalements/suivi', { jeton });
  assert.deepEqual(suivi.corps.reponses.map((x) => x.texte), ['Votre signalement relève de CC Transmission : nous le lui avons transmis.']);
  assert.doesNotMatch(JSON.stringify(suivi.corps), /compétence communautaire|cc-transmission/);
});

test('liste et fiche : « Transmis le … à … », filtre « transmis »', opts, async () => {
  const l = await admin('A', '/api/admin/signalements?statut=transmis');
  assert.deepEqual(l.corps.signalements.map((x) => x.id), [idA]);
  assert.equal(l.corps.signalements[0].transmis_a, 'signalements@cc-transmission.essai.invalid');
  assert.ok(l.corps.signalements[0].transmis_le);
  const f = await admin('A', `/api/admin/signalements/${idA}`);
  assert.equal(f.corps.evenements.at(-1).transmis_a, 'signalements@cc-transmission.essai.invalid');
  assert.deepEqual(f.corps.intercommunalite, { nom: 'CC Transmission', email: 'signalements@cc-transmission.essai.invalid' });
  // Un signalement non transmis n’apparaît pas sous le filtre.
  await habitant('trans-a', 'api/signalements', { categorie: CAT.A, description: 'Non transmis' });
  const l2 = await admin('A', '/api/admin/signalements?statut=transmis');
  assert.deepEqual(l2.corps.signalements.map((x) => x.id), [idA]);
});

test('2ᵉ transmission : 409 sans confirmation, acceptée avec', opts, async () => {
  mails.length = 0;
  const r = await transmettre('A', idA);
  assert.equal(r.status, 409);
  assert.ok(r.corps.transmis_le);
  assert.equal(mails.length, 0);
  const ok = await transmettre('A', idA, { confirmer: true, reponse: 'Transmis de nouveau à la communauté de communes.' });
  assert.equal(ok.status, 200);
  assert.equal(mails.length, 1);
  const n = await enBase('SELECT count(*)::int AS n FROM signalement_evenement WHERE signalement_id = $1 AND transmis_a IS NOT NULL', [idA]);
  assert.equal(n[0].n, 2);
});
