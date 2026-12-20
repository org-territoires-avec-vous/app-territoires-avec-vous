// « C’est mon entreprise / mon association », « Mon association n’y est pas »
// (T31, décision 0068). SIRET et n° RNA sont publics : le code part à
// l’adresse déjà connue de la fiche quand il y en a une ; sinon à l’adresse
// saisie, et un retrait n’est qu’un masque que la mairie lève. Récapitulatif
// quotidien à la mairie. Cloisonnement : une commune n’atteint pas l’autre.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { request } from 'node:http';
import pg from 'pg';
import { urlBase, connecter, poserContexte, essai } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { appliquer } from '../../lib/annuaire.js';
import { envoyerRecapAnnuaire } from '../../lib/annuaire-interesses.js';

const url = urlBase('DATABASE_URL');
const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(7801);
const A = uid(7811); const B = uid(7812);
const U = uid(7891);
const HOTE = 'interesses.essai.invalid';
const ADMIN_EMAIL = 'mairie-7891@essai.invalid';
const ASSO_EMAIL = 'contact@foot.essai.invalid';
const SIRET = '00000000100011';
const ADMINS = { A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A } };

let pool; let serveur; let port;
const mails = [];
const dernierCode = () => /([0-9]{3}) ([0-9]{3})/.exec(mails.at(-1).texte).slice(1).join('');

async function nettoyer(c) {
  for (const tb of ['annuaire_evenement', 'annuaire_demande', 'annuaire_complement', 'annuaire_masque', 'annuaire_fiche', 'domaine']) {
    await c.query(`DELETE FROM ${tb} WHERE territoire_id = $1`, [T]);
  }
  await c.query('DELETE FROM role_attribution WHERE utilisateur_id = $1', [U]);
}
// Les compteurs de demandes (limite_connexion) ne se lisent que par le propriétaire.
const h = (s) => createHash('sha256').update(s).digest();
async function oublierLimites() {
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try {
    const cles = [...['127.0.0.1', '::ffff:127.0.0.1', '::1'].map((ip) => h(`annuaire-ip:${ip}`)),
      ...[ASSO_EMAIL, 'moi@essai.invalid', 'autre@essai.invalid', 'asso@essai.invalid'].map((e) => h(`annuaire-email:${e}`))];
    await c.query('DELETE FROM limite_connexion WHERE cle = ANY($1)', [cles]);
  } finally { await c.end(); }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000781', 'CC Intéressés', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '99795', 'Inter A', 'inter-a', true, 'active'), ($2, $3, '99796', 'Inter B', 'inter-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, $2, 'Admin intéressés') ON CONFLICT (id) DO NOTHING`, [U, ADMIN_EMAIL]);
    await c.query(`INSERT INTO role_attribution (utilisateur_id, role, territoire_id, commune_id) VALUES ($1, 'admin_commune', $2, $3)`, [U, T, A]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/inter-a/', $2, $3, 'provisoire'), ($1, '/inter-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
    await c.query(`INSERT INTO annuaire_fiche (territoire_id, commune_id, genre, cle, nom, email, source) VALUES
                     ($1, $2, 'association', 'nom:football club', 'Football Club', $3, 'site_commune'),
                     ($1, $2, 'association', 'nom:chorale', 'Chorale', NULL, 'site_commune'),
                     ($1, $2, 'entreprise', $4, 'ÉPICERIE DU BOURG', NULL, 'sirene')`, [T, A, ASSO_EMAIL, `siret:${SIRET}`]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', envoyerMail: async (m) => { mails.push(m); },
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
  }).listen(0);
  port = serveur.address().port;
});
beforeEach(async () => { if (!opts.skip) await oublierLimites(); });

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
  await oublierLimites();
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
const demander = (corps, commune = 'inter-a') => http(HOTE, `/${commune}/api/annuaire/demande`, { methode: 'POST', corps });
const confirmer = (demande, code, commune = 'inter-a') => http(HOTE, `/${commune}/api/annuaire/confirmer`, { methode: 'POST', corps: { demande, code } });
const fiches = async (genre, commune = 'inter-a') => (await http(HOTE, `/${commune}/api/annuaire/${genre}`)).corps.fiches;
const RNA = 'W451000001';

test('association : le code part à l’adresse que porte déjà la fiche, pas à celle saisie', opts, async () => {
  const r = await demander({ genre: 'association', action: 'completer', cle: 'nom:football club', identifiant: RNA,
    email: 'autre@essai.invalid', description: 'École de foot dès 5 ans.', telephone: '02 00 00 00 01' });
  assert.equal(r.status, 200, JSON.stringify(r.corps));
  assert.equal(r.corps.envoye_a, 'c…@foot.essai.invalid');
  assert.equal(r.corps.adresse_connue, true);
  assert.equal(mails.at(-1).a, ASSO_EMAIL);
  assert.doesNotMatch(JSON.stringify(r.corps), /contact@/, 'l’adresse n’est montrée que masquée');
  const code = dernierCode();
  const faux = code === '000000' ? '111111' : '000000';
  assert.equal((await confirmer(r.corps.demande, faux)).status, 400);
  assert.equal((await confirmer(r.corps.demande, code)).corps.action, 'completer');
  assert.equal((await confirmer(r.corps.demande, code)).status, 400, 'usage unique');
  const f = (await fiches('associations')).find((x) => x.nom === 'Football Club');
  assert.equal(f.description, 'École de foot dès 5 ans.');
  assert.equal(f.complete, true);
});

test('une fiche complétée : le code suivant part à l’adresse qui l’a complétée', opts, async () => {
  const r1 = await demander({ genre: 'association', action: 'completer', cle: 'nom:chorale', identifiant: RNA, email: 'asso@essai.invalid', site: 'https://chorale.essai.invalid/' });
  assert.equal(r1.corps.adresse_connue, false);
  assert.equal((await confirmer(r1.corps.demande, dernierCode())).status, 200);
  // Quelqu’un d’autre tente ensuite de retirer la chorale avec sa propre adresse.
  const r2 = await demander({ genre: 'association', action: 'retirer', cle: 'nom:chorale', identifiant: RNA, email: 'autre@essai.invalid' });
  assert.equal(mails.at(-1).a, 'asso@essai.invalid');
  assert.equal(r2.corps.adresse_connue, true);
});

test('entreprise : SIRET qui ne correspond pas refusé ; retrait = masque, que la mairie lève', opts, async () => {
  assert.equal((await demander({ genre: 'entreprise', action: 'retirer', cle: `siret:${SIRET}`, identifiant: '00000000100012', email: 'moi@essai.invalid' })).status, 404);
  assert.equal((await demander({ genre: 'entreprise', action: 'retirer', cle: `siret:${SIRET}`, identifiant: SIRET })).status, 400, 'sans adresse connue, une adresse est exigée');
  const r = await demander({ genre: 'entreprise', action: 'retirer', cle: `siret:${SIRET}`, identifiant: '000 000 001 00011', email: 'Moi@Essai.invalid' });
  assert.equal(r.status, 200, JSON.stringify(r.corps));
  assert.equal(mails.at(-1).a, 'moi@essai.invalid');
  assert.equal((await confirmer(r.corps.demande, dernierCode())).corps.action, 'retirer');
  assert.deepEqual(await fiches('entreprises'), []);
  const console = await http('127.0.0.1', '/api/admin/annuaire', { qui: 'A' });
  const f = console.corps.entreprises.fiches[0];
  assert.equal(f.masque_par, 'moi@essai.invalid');
  assert.equal((await http('127.0.0.1', '/api/admin/annuaire/afficher', { methode: 'POST', corps: { genre: 'entreprise', cle: `siret:${SIRET}` }, qui: 'A' })).status, 200);
  assert.equal((await fiches('entreprises')).length, 1, 'rétablie en un clic');
});

test('5 codes faux font tomber la demande, même pour le bon code ensuite', opts, async () => {
  const r = await demander({ genre: 'entreprise', action: 'completer', cle: `siret:${SIRET}`, identifiant: SIRET, email: 'moi@essai.invalid', telephone: '02 00 00 00 09' });
  const code = dernierCode();
  const faux = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) assert.equal((await confirmer(r.corps.demande, faux)).status, 400);
  assert.equal((await confirmer(r.corps.demande, code)).status, 400);
});

test('6ᵉ demande de l’heure vers la même adresse refusée', opts, async () => {
  const corps = { genre: 'entreprise', action: 'completer', cle: `siret:${SIRET}`, identifiant: SIRET, email: 'moi@essai.invalid', telephone: '02 00 00 00 09' };
  for (let i = 0; i < 5; i += 1) assert.equal((await demander(corps)).status, 200);
  assert.equal((await demander(corps)).status, 429);
});

test('« Mon association n’y est pas » : publiée, jamais retirée par une lecture du site', opts, async () => {
  const r = await demander({ genre: 'association', action: 'declarer', identifiant: 'w451000099', nom: 'Club de lecture', activite: 'Culture', email: 'asso@essai.invalid' });
  assert.equal(r.status, 200, JSON.stringify(r.corps));
  assert.equal((await confirmer(r.corps.demande, dernierCode())).corps.action, 'declarer');
  const f = (await fiches('associations')).find((x) => x.nom === 'Club de lecture');
  assert.equal(f.declaree, true);
  assert.equal(f.activite, 'Culture');
  assert.equal((await demander({ genre: 'association', action: 'declarer', identifiant: 'W451000099', nom: 'Doublon', email: 'asso@essai.invalid' })).status, 409);
  // Lecture du site : la liste lue ne la porte pas, elle reste.
  await appliquer(pool, { commune_id: A, territoire_id: T }, 'association',
    [{ cle: 'nom:football club', nom: 'Football Club', email: ASSO_EMAIL }, { cle: 'nom:chorale', nom: 'Chorale' }], { source: 'site_commune', libelle: 'association(s)' });
  assert.ok((await fiches('associations')).some((x) => x.nom === 'Club de lecture'));
});

test('cloisonnement : B n’atteint ni les fiches ni les demandes de A ; la mairie n’écrit pas un complément', opts, async () => {
  assert.equal((await demander({ genre: 'entreprise', action: 'completer', cle: `siret:${SIRET}`, identifiant: SIRET, email: 'moi@essai.invalid', telephone: '02 00 00 00 09' }, 'inter-b')).status, 404);
  const r = await demander({ genre: 'entreprise', action: 'completer', cle: `siret:${SIRET}`, identifiant: SIRET, email: 'moi@essai.invalid', telephone: '02 00 00 00 08' });
  assert.equal((await confirmer(r.corps.demande, dernierCode(), 'inter-b')).status, 400, 'le jeton de A ne vaut rien sur B');
  const c = await connecter(url);
  try {
    await c.query('BEGIN');
    await essai(c, async () => {
      await poserContexte(c, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U });
      await assert.rejects(c.query(
        `INSERT INTO annuaire_complement (territoire_id, commune_id, genre, cle, identifiant, par_email) VALUES ($1, $2, 'entreprise', $3, $4, 'x@essai.invalid')`,
        [T, A, `siret:${SIRET}`, SIRET]), /row-level security/);
    });
    await essai(c, async () => {
      await poserContexte(c, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U });
      assert.equal((await c.query('SELECT count(*)::int AS n FROM annuaire_demande')).rows[0].n, 0, 'les demandes (empreintes des codes) ne se lisent pas');
    });
  } finally { await c.query('ROLLBACK').catch(() => {}); await c.end(); }
});

test('récapitulatif : les gestes d’avant aujourd’hui, une fois, aux admins de la commune', opts, async () => {
  await enSuperAdmin(url, (c) => c.query(`UPDATE annuaire_evenement SET le = now() - interval '2 days' WHERE commune_id = $1`, [A]));
  const envois = [];
  const r = await envoyerRecapAnnuaire(pool, async (m) => { envois.push(m); });
  const ici = r.find((x) => x.commune_id === A);
  assert.equal(ici.envoye, true);
  const m = envois.find((x) => x.a === ADMIN_EMAIL);
  assert.match(m.texte, /Fiches complétées/);
  assert.match(m.texte, /Football Club \(association\) — par contact@foot\.essai\.invalid/);
  assert.match(m.texte, /Retraits demandés/);
  assert.match(m.texte, /Associations déclarées \(1\)/);
  assert.match(m.texte, /inter-a\/admin#onglet-annuaire/);
  assert.equal((await envoyerRecapAnnuaire(pool, async (x) => { envois.push(x); })).find((x) => x.commune_id === A), undefined, 'une seule fois');
});
