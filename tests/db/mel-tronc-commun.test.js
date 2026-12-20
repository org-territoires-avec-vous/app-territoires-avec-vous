// Tronc commun de MEL (décision 0060) : règles nationales de la plateforme, et
// modèles de FAQ du territoire ajoutés en un clic par l’intercommunalité, pour
// son seul département ou sa seule intercommunalité ; la plus locale gagne.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(7301); const T2 = uid(7302);
const A = uid(7311); const Z = uid(7314);
const U = uid(7391);
const HOTE = 'tronc-commun.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  T: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
  T2: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T2, commune_id: null },
};

let pool; let serveur; let port;

async function nettoyer(c) {
  for (const t of [T, T2]) {
    await c.query('DELETE FROM mel_question WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM faq_entree WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [t]);
  }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000731', 'CC Tronc commun', true), ($2, '999000732', 'CC Ailleurs tronc', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await nettoyer(c);
    // A est dans le Loiret (45), Z ailleurs (99).
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, departement) VALUES
                     ($1, $3, '99731', 'Tronc A', 'tronc-a', true, 'active', '45'),
                     ($2, $4, '99734', 'Tronc Z', 'tronc-z', true, 'active', '99')
                   ON CONFLICT (id) DO UPDATE SET departement = EXCLUDED.departement`, [A, Z, T, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'tronc-7391@essai.invalid', 'Admin tronc') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/tronc-a/', $2, $3, 'provisoire'), ($1, '/tronc-z/', $4, $5, 'provisoire')`, [HOTE, T, A, T2, Z]);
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
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    // Un vrai numéro de département laissé derrière soi ferait lire ce département
    // par la tâche des carburants des autres tests.
    await c.query('UPDATE commune SET departement = NULL WHERE id = ANY($1)', [[A, Z]]);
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
const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => http('127.0.0.1', chemin, { methode, corps, qui });
const demander = (commune, question) => http(HOTE, `/${commune}/api/mel`, { methode: 'POST', corps: { question } }).then((r) => r.corps);

// Questions types des règles nationales ajoutées, et ce qu’elles ne doivent pas prendre.
const NATIONALES = [
  ['Faut-il une autorisation pour une clôture ?', /R421-12/],
  ['Je veux poser un grillage au fond du jardin', /clôture n’est soumise/],
  ['Abri de jardin de 12 m² : quelle démarche ?', /de 5 à 20 m², déclaration préalable/],
  ['Je voudrais construire une piscine', /10 m² ou moins/],
  ['Agrandissement de ma maison', /40 m² dans une zone urbaine/],
  ['Puis-je avoir des poules ?', /règlement sanitaire départemental/],
  ['Je voudrais installer une ruche', /mesdemarches\.agriculture\.gouv\.fr/],
  ['Aide pour le raccordement à la fibre', /attestation d’échec de raccordement/],
  ['Comment ouvrir le compteur d’électricité ?', /fournisseur de votre choix/],
];

test('règles nationales : chaque question type trouve sa réponse, au nom de la commune, dans tout territoire', opts, async () => {
  for (const commune of ['tronc-a', 'tronc-z']) {
    for (const [question, attendu] of NATIONALES) {
      const r = await demander(commune, question);
      assert.equal(r.origine, 'faq', `${commune} : ${question}`);
      assert.match(r.reponse, attendu, `${commune} : ${question}`);
      assert.doesNotMatch(r.reponse, /\{commune\}|Mézières/);
    }
  }
  // Les questions de formulaire restent au cerfa ; une aide qui n’est pas la fibre ne part pas à la fibre.
  assert.match((await demander('tronc-z', 'Quel cerfa pour une déclaration préalable de clôture ?')).reponse, /cerfa 16702/);
  assert.match((await demander('tronc-z', 'Quel formulaire pour une piscine ?')).reponse, /10 m² ou moins[\s\S]*cerfa 16702/);
  assert.doesNotMatch((await demander('tronc-z', 'Une subvention pour le raccordement au tout-à-l’égout ?')).reponse ?? '', /fibre/);
});

test('modèles : proposés selon le département des communes, jamais ailleurs', opts, async () => {
  const t = (await admin('T', '/api/admin/territoire/mel')).corps;
  assert.deepEqual(t.modeles.map((m) => [m.id, m.ajoute]), [['bruit-loiret', false], ['fibre-loiret', false]]);
  assert.ok(t.modeles.every((m) => m.origine && m.question && m.reponse));
  const t2 = (await admin('T2', '/api/admin/territoire/mel')).corps;
  assert.deepEqual(t2.modeles, []);
  assert.equal((await admin('T2', '/api/admin/territoire/mel/modeles/bruit-loiret', {})).status, 400, 'hors du Loiret : refusé');
  assert.equal((await admin('T', '/api/admin/territoire/mel/modeles/dechetteries-cctvl', {})).status, 400, 'autre intercommunalité : refusé');
  assert.equal((await admin('A', '/api/admin/territoire/mel/modeles/bruit-loiret', {})).status, 403, 'une mairie n’ajoute pas de modèle');
});

test('ajout en un clic : une seule fois, journalisé ; répond dans le territoire, pas ailleurs', opts, async () => {
  assert.notEqual((await demander('tronc-a', 'À quelle heure puis-je tondre le dimanche ?')).origine, 'faq', 'rien avant l’ajout');
  const r = await admin('T', '/api/admin/territoire/mel/modeles/bruit-loiret', {});
  assert.equal(r.status, 201);
  assert.equal((await admin('T', '/api/admin/territoire/mel/modeles/bruit-loiret', {})).status, 409);
  const t = (await admin('T', '/api/admin/territoire/mel')).corps;
  assert.deepEqual(t.modeles.map((m) => [m.id, m.ajoute]), [['bruit-loiret', true], ['fibre-loiret', false]]);
  assert.ok(t.entrees.some((e) => e.id === r.corps.id && e.modele === 'bruit-loiret'));
  const a = await demander('tronc-a', 'À quelle heure puis-je tondre le dimanche ?');
  assert.equal(a.origine, 'faq');
  assert.match(a.reponse, /arrêté préfectoral du 1er mars 1999/);
  assert.match(a.reponse, /la mairie de Tronc A/);
  assert.notEqual((await demander('tronc-z', 'À quelle heure puis-je tondre le dimanche ?')).origine, 'faq', 'autre territoire : rien');
  const journal = await enSuperAdmin(url, (c) => c.query(
    `SELECT count(*)::int AS n FROM journal_admin WHERE action = 'mel.modele_territoire' AND detail->>'modele' = 'bruit-loiret' AND cible = $1`, [r.corps.id],
  ).then((x) => x.rows[0].n));
  assert.equal(journal, 1);
});

test('modèle ajouté : modifiable et désactivable comme toute entrée du territoire', opts, async () => {
  const id = (await admin('T', '/api/admin/territoire/mel/modeles/fibre-loiret', {})).corps.id;
  assert.equal((await admin('T', `/api/admin/territoire/mel/faq/${id}`, { question: 'Comment avoir la fibre ?', reponse: 'Texte relu par l’intercommunalité, {commune}.', active: true }, 'PUT')).status, 200);
  assert.equal((await demander('tronc-a', 'Suis-je éligible à la fibre ?')).reponse, 'Texte relu par l’intercommunalité, Tronc A.', 'le motif du modèle est gardé');
  assert.match((await demander('tronc-a', 'Une aide pour le raccordement à la fibre ?')).reponse, /attestation d’échec/, 'l’aide nationale garde la main');
  assert.equal((await admin('T', `/api/admin/territoire/mel/faq/${id}`, { question: 'Comment avoir la fibre ?', reponse: 'x', active: false }, 'PUT')).status, 200);
  assert.notEqual((await demander('tronc-a', 'Suis-je éligible à la fibre ?')).origine, 'faq');
  assert.equal((await admin('T', '/api/admin/territoire/mel/modeles/fibre-loiret', {})).status, 409, 'désactivé, il ne se réajoute pas en double');
});
