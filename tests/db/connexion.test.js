// Connexion des admins par lien e-mail (T07, décision 0006).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { randomInt } from 'node:crypto';
import pg from 'pg';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';

const url = urlBase('DATABASE_URL');
const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url && urlProprietaire ? false : 'DATABASE_URL ou DATABASE_MIGRATOR_URL absente' };

const T = uid(7001); const A = uid(7011); const B = uid(7012);
const HOTE = 'connexion.essai.invalid';
const AUTRE_HOTE = 'autre.essai.invalid';
// Adresses e-mail propres à ce passage : la limitation de débit compte sur une heure.
const run = `${Date.now()}${randomInt(1e6)}`;
const ADMIN = { id: uid(7021), email: `admin-a-${run}@essai.invalid` };
const INACTIF = { id: uid(7022), email: `inactif-${run}@essai.invalid` };
// Un second admin : chaque adresse n’a droit qu’à 5 demandes par heure.
const ADMIN2 = { id: uid(7023), email: `admin-a2-${run}@essai.invalid` };
// Les tests du code (décision 0061) ont leurs propres adresses, pour la même raison.
const ADMIN3 = { id: uid(7024), email: `admin-a3-${run}@essai.invalid` };
const ADMIN4 = { id: uid(7025), email: `admin-a4-${run}@essai.invalid` };
// La session d’un an (migration 0039), pour la même raison.
const ADMIN5 = { id: uid(7026), email: `admin-a5-${run}@essai.invalid` };
// Une IP fictive par passage (X-Forwarded-For, proxy de confiance = boucle locale).
const ip = () => `198.51.100.${randomInt(1, 255)}`;

const mails = [];
let pool; let serveur; let port;

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
    await c.query('DELETE FROM role_attribution WHERE territoire_id = $1', [T]);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000701', 'Connexion', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99701', 'Connexion A', 'connexion-a', true, 'active'),
                     ($2, $3, '99702', 'Connexion B', 'connexion-b', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/commune-a/', $3, $4, 'provisoire'), ($1, '/commune-b/', $3, $5, 'provisoire'),
                     ($2, '/', $3, $4, 'propre')`, [HOTE, AUTRE_HOTE, T, A, B]);
    await c.query('DELETE FROM utilisateur WHERE id = ANY($1)', [[ADMIN.id, INACTIF.id, ADMIN2.id, ADMIN3.id, ADMIN4.id, ADMIN5.id]]);
    await c.query(`INSERT INTO utilisateur (id, email, nom, actif) VALUES ($1, $2, 'Admin A', true), ($3, $4, 'Inactif', false),
                     ($5, $6, 'Admin A2', true), ($7, $8, 'Admin A3', true), ($9, $10, 'Admin A4', true),
                     ($11, $12, 'Admin A5', true)`,
    [ADMIN.id, ADMIN.email, INACTIF.id, INACTIF.email, ADMIN2.id, ADMIN2.email, ADMIN3.id, ADMIN3.email, ADMIN4.id, ADMIN4.email, ADMIN5.id, ADMIN5.email]);
    await c.query(`INSERT INTO role_attribution (utilisateur_id, role, territoire_id, commune_id) VALUES
                     ($1, 'admin_commune', $4, $5), ($2, 'admin_commune', $4, $5), ($3, 'admin_commune', $4, $5),
                     ($6, 'admin_commune', $4, $5), ($7, 'admin_commune', $4, $5), ($8, 'admin_commune', $4, $5)`,
    [ADMIN.id, INACTIF.id, ADMIN2.id, T, A, ADMIN3.id, ADMIN4.id, ADMIN5.id]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, envoyerMail: async (m) => { mails.push(m); } }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, async (c) => {
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
    await c.query('DELETE FROM role_attribution WHERE territoire_id = $1', [T]);
  });
});

function http({ hote = HOTE, chemin, methode = 'GET', corps = null, cookie = null, xff = ip() }) {
  return new Promise((resolve, reject) => {
    const headers = { host: hote, 'x-forwarded-for': xff };
    if (corps !== null) headers['content-type'] = 'application/x-www-form-urlencoded';
    if (cookie) headers.cookie = cookie;
    const req = request({ host: '127.0.0.1', port, path: chemin, method: methode, headers }, (res) => {
      const m = [];
      res.on('data', (x) => m.push(x));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, corps: Buffer.concat(m).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(corps === null ? undefined : new URLSearchParams(corps).toString());
  });
}

const demander = (email, opts2 = {}) => http({ chemin: '/commune-a/connexion/demande', methode: 'POST', corps: { email }, ...opts2 });
const consommer = (jeton, chemin = '/commune-a/connexion/lien', hote = HOTE) => http({ hote, chemin, methode: 'POST', corps: { jeton } });
const attendreMail = async (n) => { for (let i = 0; i < 50 && mails.length < n; i++) await new Promise((r) => setTimeout(r, 20)); };

async function nouveauLien(qui = ADMIN) {
  const avant = mails.length;
  const r = await demander(qui.email);
  assert.equal(r.status, 202);
  await attendreMail(avant + 1);
  const m = mails[avant];
  assert.ok(m, 'mail envoyé');
  const lien = /(https?:\/\/\S+)/.exec(m.texte)[1];
  const demande = /name="demande" value="([A-Za-z0-9_-]{43})"/.exec(r.corps)[1];
  const code = /\b(\d{3}) (\d{3})\b/.exec(m.texte).slice(1).join('');
  return { m, lien, jeton: new URL(lien).searchParams.get('jeton'), demande, code };
}

async function avecProprietaire(fn) {
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

test('réponse identique pour un e-mail connu ou inconnu ; un seul mail, vers le connu', opts, async () => {
  const avant = mails.length;
  const connu = await demander(ADMIN.email);
  const inconnu = await demander(`personne-${run}@essai.invalid`);
  const inactif = await demander(INACTIF.email);
  const malForme = await demander('pas-un-email');
  // Seul le jeton de la demande (aléatoire, tiré pour toute demande) diffère.
  const sansJeton = (c) => c.replace(/name="demande" value="[A-Za-z0-9_-]{43}"/, 'name="demande" value="…"');
  assert.match(connu.corps, /name="demande" value="[A-Za-z0-9_-]{43}"/);
  for (const r of [inconnu, inactif, malForme]) {
    assert.equal(r.status, connu.status);
    assert.equal(sansJeton(r.corps), sansJeton(connu.corps));
  }
  assert.equal(connu.status, 202);
  await attendreMail(avant + 1);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(mails.length, avant + 1);
  assert.equal(mails[avant].a, ADMIN.email);
  assert.match(mails[avant].texte, new RegExp(`http://${HOTE.replaceAll('.', '\\.')}/commune-a/connexion/lien\\?jeton=[A-Za-z0-9_-]{43}`));
});

test('le lien ne vaut que sur son adresse : autre commune de l’adresse partagée, autre hôte', opts, async () => {
  const { jeton } = await nouveauLien();
  assert.equal((await consommer(jeton, '/commune-b/connexion/lien')).status, 400);
  assert.equal((await consommer(jeton, '/connexion/lien', AUTRE_HOTE)).status, 400);
  // Toujours utilisable sur sa propre adresse : les essais ailleurs ne l’ont pas consommé.
  assert.equal((await consommer(jeton)).status, 303);
});

test('le lien est à usage unique ; un GET ne le consomme pas', opts, async () => {
  const { jeton, lien } = await nouveauLien();
  const g = await http({ chemin: new URL(lien).pathname + new URL(lien).search });
  assert.equal(g.status, 200);
  assert.match(g.corps, /method="post"/);
  assert.equal((await consommer(jeton)).status, 303);
  assert.equal((await consommer(jeton)).status, 400);
});

test('le lien expire à 15 minutes', opts, async () => {
  const { jeton } = await nouveauLien();
  const duree = await avecProprietaire((c) => c.query(
    `SELECT extract(epoch FROM expire_le - now())::int AS s FROM lien_connexion WHERE utilise_le IS NULL
      AND utilisateur_id = $1 ORDER BY expire_le DESC LIMIT 1`, [ADMIN.id]).then((r) => r.rows[0].s));
  assert.ok(duree > 14 * 60 && duree <= 15 * 60, `durée ${duree} s`);
  await avecProprietaire((c) => c.query(`UPDATE lien_connexion SET expire_le = now() - interval '1 second' WHERE utilisateur_id = $1 AND utilise_le IS NULL`, [ADMIN.id]));
  assert.equal((await consommer(jeton)).status, 400);
});

test('cookie HttpOnly, Secure, SameSite=Lax, limité à l’adresse ; la déconnexion révoque la session', opts, async () => {
  const { jeton } = await nouveauLien();
  const r = await consommer(jeton);
  assert.equal(r.status, 303);
  assert.equal(r.headers.location, '/commune-a/admin');
  const sc = r.headers['set-cookie'][0];
  for (const attr of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/commune-a/']) assert.ok(sc.includes(attr), `${attr} dans ${sc}`);
  const cookie = sc.split(';')[0];

  const journal = (chemin = '/commune-a/api/admin/journal', hote = HOTE) => http({ hote, chemin, cookie }).then((x) => x.status);
  assert.equal(await journal(), 200);
  assert.equal((await http({ chemin: '/commune-a/admin', cookie })).status, 200);
  // La session de A ne vaut ni sur B (même hôte), ni sur un autre hôte.
  assert.equal(await journal('/commune-b/api/admin/journal'), 401);
  assert.equal(await journal('/api/admin/journal', AUTRE_HOTE), 401);

  const fin = await http({ chemin: '/commune-a/connexion/fin', methode: 'POST', cookie });
  assert.equal(fin.status, 303);
  assert.match(fin.headers['set-cookie'][0], /Max-Age=0/);
  assert.equal(await journal(), 401, 'session révoquée en base, pas seulement le cookie effacé');
});

test('session d’un an glissant : en base, et le cookie renvoyé à chaque lecture', opts, async () => {
  const UN_AN = 365 * 24 * 3600;
  const { jeton } = await nouveauLien(ADMIN5);
  const r = await consommer(jeton);
  assert.match(r.headers['set-cookie'][0], new RegExp(`Max-Age=${UN_AN};`));
  const cookie = r.headers['set-cookie'][0].split(';')[0];
  const reste = () => avecProprietaire((c) => c.query(
    `SELECT extract(epoch FROM expire_le - now())::int AS s FROM session WHERE utilisateur_id = $1 AND revoquee_le IS NULL
      ORDER BY expire_le DESC LIMIT 1`, [ADMIN5.id]).then((x) => x.rows[0].s));
  assert.ok(await reste() > UN_AN - 60, 'un an à la connexion');
  // Session vieillie : un passage la repousse d’un an, et le cookie suit.
  await avecProprietaire((c) => c.query(`UPDATE session SET expire_le = now() + interval '2 days' WHERE utilisateur_id = $1 AND revoquee_le IS NULL`, [ADMIN5.id]));
  const g = await http({ chemin: '/commune-a/api/admin/journal', cookie });
  assert.equal(g.status, 200);
  assert.ok(await reste() > UN_AN - 60, 'repoussée d’un an');
  assert.equal(g.headers['set-cookie']?.[0], `${cookie}; Path=/commune-a/; Max-Age=${UN_AN}; HttpOnly; Secure; SameSite=Lax`);
  // Sans session valide, aucun cookie n’est posé ; une écriture n’y touche pas.
  assert.equal((await http({ chemin: '/commune-a/api/admin/journal' })).headers['set-cookie'], undefined);
  assert.equal((await http({ chemin: '/commune-b/api/admin/journal', cookie })).headers['set-cookie'], undefined);
});

test('utilisateur désactivé : sa session ne vaut plus', opts, async () => {
  const { jeton } = await nouveauLien(ADMIN2);
  const cookie = (await consommer(jeton)).headers['set-cookie'][0].split(';')[0];
  assert.equal((await http({ chemin: '/commune-a/api/admin/journal', cookie })).status, 200);
  await enSuperAdmin(url, (c) => c.query('UPDATE utilisateur SET actif = false WHERE id = $1', [ADMIN2.id]));
  assert.equal((await http({ chemin: '/commune-a/api/admin/journal', cookie })).status, 401);
});

test('au-delà de 5 demandes par heure pour une adresse e-mail : 429, connue ou non', opts, async () => {
  for (const email of [`limite-${run}@essai.invalid`, `limite-connue-${run}@essai.invalid`]) {
    const statuts = [];
    for (let i = 0; i < 6; i++) statuts.push((await demander(email)).status);
    assert.deepEqual(statuts, [202, 202, 202, 202, 202, 429], email);
  }
});

test('limitation par IP : une même IP ne balaie pas les adresses', opts, async () => {
  const xff = `192.0.2.${randomInt(1, 255)}`;
  const statuts = [];
  for (let i = 0; i < 31; i++) statuts.push((await demander(`balayage-${run}-${i}@essai.invalid`, { xff })).status);
  assert.equal(statuts.filter((s) => s === 202).length, 30);
  assert.equal(statuts.at(-1), 429);
});

// Code à 6 chiffres (décision 0061) : saisi dans la page de la demande.
const saisirCode = (demande, code, chemin = '/commune-a/connexion/code', hote = HOTE) => http({ hote, chemin, methode: 'POST', corps: { demande, code } });

test('le code ouvre la session dans le navigateur de la demande ; il consomme aussi le lien', opts, async () => {
  const { demande, code, jeton, m } = await nouveauLien(ADMIN3);
  assert.match(m.sujet, /\d{3} \d{3}/);
  const r = await saisirCode(demande, `${code.slice(0, 3)} ${code.slice(3)}`);
  assert.equal(r.status, 303);
  assert.equal(r.headers.location, '/commune-a/admin');
  const cookie = r.headers['set-cookie'][0].split(';')[0];
  assert.equal((await http({ chemin: '/commune-a/api/admin/journal', cookie })).status, 200);
  assert.equal((await saisirCode(demande, code)).status, 400, 'usage unique');
  assert.equal((await consommer(jeton)).status, 400, 'le lien a servi avec le code');
});

test('le code ne vaut qu’avec le jeton de sa demande, et sur son adresse', opts, async () => {
  const { demande, code } = await nouveauLien(ADMIN3);
  const { demande: autre } = await nouveauLien(ADMIN3);
  assert.equal((await saisirCode(autre, code)).status, 400, 'code d’une autre demande');
  assert.equal((await saisirCode(demande, code, '/commune-b/connexion/code')).status, 400);
  assert.equal((await saisirCode(demande, code, '/connexion/code', AUTRE_HOTE)).status, 400);
  assert.equal((await saisirCode(demande, code)).status, 303, 'toujours valable chez elle');
});

test('5 codes faux annulent la demande ; le code n’est pas en clair en base', opts, async () => {
  const { demande, code, jeton } = await nouveauLien(ADMIN4);
  const faux = String((Number(code) + 1) % 1e6).padStart(6, '0');
  for (let i = 0; i < 5; i++) {
    const r = await saisirCode(demande, faux);
    assert.equal(r.status, 400);
    assert.match(r.corps, /name="demande"/, 'la page propose de réessayer');
  }
  assert.equal((await saisirCode(demande, code)).status, 400, 'le bon code ne vaut plus');
  const ligne = await avecProprietaire((c) => c.query('SELECT code_hash, essais FROM lien_connexion WHERE jeton_hash = sha256($1::bytea)',
    [Buffer.from(jeton)]).then((x) => x.rows[0]));
  assert.ok(ligne);
  assert.equal(ligne.essais, 5);
  assert.ok(!ligne.code_hash.toString('latin1').includes(code));
  assert.equal((await consommer(jeton)).status, 303, 'le lien du mail reste valable');
});

test('code mal formé ou demande absente : 400 sans erreur serveur', opts, async () => {
  for (const [demande, code] of [['', '123456'], ['x'.repeat(200), '123456'], ['abc', 'abcdef'], ['abc', '']]) {
    assert.equal((await saisirCode(demande, code)).status, 400);
  }
});
