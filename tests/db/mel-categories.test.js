// Catégories de MEL (décision 0065) : les questions communes se parcourent par
// catégorie ; la réponse affichée est celle que MEL donnerait ; la plus locale
// gagne ; une commune ne voit rien d’une autre ; la catégorie suit les modèles
// et les propositions validées, et ne se perd pas à un retrait.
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

const T = uid(7501); const T2 = uid(7502);
const A = uid(7511); const B = uid(7512); const Z = uid(7514);
const U = uid(7591);
const HOTE = 'categories-mel.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  T: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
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
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000751', 'CC Catégories', true), ($2, '999000752', 'CC Ailleurs catégories', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, departement) VALUES
                     ($1, $4, '99751', 'Catégorie A', 'categorie-a', true, 'active', '45'),
                     ($2, $4, '99752', 'Catégorie B', 'categorie-b', true, 'active', NULL),
                     ($3, $5, '99754', 'Catégorie Z', 'categorie-z', true, 'active', NULL)
                   ON CONFLICT (id) DO UPDATE SET departement = EXCLUDED.departement`, [A, B, Z, T, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'categories-7591@essai.invalid', 'Admin catégories') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/categorie-a/', $2, $3, 'provisoire'), ($1, '/categorie-b/', $2, $4, 'provisoire'), ($1, '/categorie-z/', $5, $6, 'provisoire')`,
    [HOTE, T, A, B, T2, Z]);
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
    await c.query('UPDATE commune SET departement = NULL WHERE id = ANY($1)', [[A, B, Z]]);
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
const categories = (commune) => http(HOTE, `/${commune}/api/mel/categories`).then((r) => r.corps.categories);
const questions = (cats, id) => cats.find((c) => c.id === id)?.questions ?? [];
const demander = (commune, question) => http(HOTE, `/${commune}/api/mel`, { methode: 'POST', corps: { question } }).then((r) => r.corps);

test('questions communes : rangées, au nom de la commune, et chacune dit ce que MEL répondrait', opts, async () => {
  const cats = await categories('categorie-z');
  assert.deepEqual(cats.map((c) => c.id), ['urbanisme', 'urbanisme_demarches', 'administratif', 'numerique']);
  assert.equal(cats[0].libelle, 'Urbanisme & Construction');
  assert.ok(questions(cats, 'administratif').some((q) => q.question === 'Comment faire mon passeport ?' && q.icone === '🛂'));
  for (const c of cats) {
    for (const q of c.questions) {
      assert.doesNotMatch(q.reponse, /\{commune\}/, q.question);
      assert.equal((await demander('categorie-z', q.question)).reponse, q.reponse, `parcourir = demander : ${q.question}`);
    }
  }
});

test('modèle ajouté : dans sa catégorie, pour le territoire seulement', opts, async () => {
  assert.equal((await admin('T', '/api/admin/territoire/mel/modeles/bruit-loiret', {})).status, 201);
  const t = (await admin('T', '/api/admin/territoire/mel')).corps;
  assert.deepEqual(t.categories.map((c) => c.id).slice(0, 2), ['urbanisme', 'urbanisme_demarches']);
  assert.equal(t.entrees.find((e) => e.modele === 'bruit-loiret').categorie, 'divers');
  assert.ok(questions(await categories('categorie-a'), 'divers').some((q) => /tondre/.test(q.question)));
  assert.deepEqual(questions(await categories('categorie-z'), 'divers'), [], 'autre territoire : rien');
});

test('la réponse propre de la commune remplace celle de la plateforme, chez elle seulement', opts, async () => {
  const r = await admin('A', '/api/admin/mel/faq', { question: 'Faut-il une autorisation pour une piscine ?', reponse: 'Piscines : voir le règlement du lotissement.', categorie: 'urbanisme' });
  assert.equal(r.status, 201);
  const piscinesA = questions(await categories('categorie-a'), 'urbanisme').filter((q) => /piscine/.test(q.question));
  assert.deepEqual(piscinesA.map((q) => q.reponse), ['Piscines : voir le règlement du lotissement.'], 'une seule fois, la locale');
  const piscinesB = questions(await categories('categorie-b'), 'urbanisme').filter((q) => /piscine/.test(q.question));
  assert.match(piscinesB[0].reponse, /10 m² ou moins/, 'la commune voisine garde la nationale');

  assert.equal((await admin('A', '/api/admin/mel/faq', { question: 'Une question ?', reponse: 'Oui.', categorie: 'autre' })).status, 400);
  // Un retrait qui ne dit rien de la catégorie ne la perd pas.
  assert.equal((await admin('A', `/api/admin/mel/faq/${r.corps.id}`, { question: 'Faut-il une autorisation pour une piscine ?', reponse: 'Piscines : voir le règlement du lotissement.', active: false }, 'PUT')).status, 200);
  const { entrees } = (await admin('A', '/api/admin/mel/faq')).corps;
  assert.equal(entrees.find((e) => e.id === r.corps.id).categorie, 'urbanisme');
  assert.match(questions(await categories('categorie-a'), 'urbanisme').find((q) => /piscine/.test(q.question)).reponse, /10 m² ou moins/, 'retirée : la nationale revient');
});

test('proposition validée : la catégorie de la mairie suit, sauf choix de l’intercommunalité', opts, async () => {
  const e = await admin('A', '/api/admin/mel/faq', { question: 'Où déposer les sapins de Noël ?', reponse: 'Au point de collecte de {commune}.', categorie: 'dechets' });
  const p = await admin('A', `/api/admin/mel/faq/${e.corps.id}/proposer`, {});
  assert.equal(p.status, 201);
  const t = (await admin('T', '/api/admin/territoire/mel')).corps;
  assert.equal(t.propositions.find((x) => x.id === p.corps.id).categorie, 'dechets');
  const v = await admin('T', `/api/admin/territoire/mel/propositions/${p.corps.id}/valider`, { question: 'Où déposer les sapins de Noël ?', reponse: 'Au point de collecte de {commune}.' });
  assert.equal(v.status, 200);
  const sapins = questions(await categories('categorie-b'), 'dechets');
  assert.deepEqual(sapins.map((q) => q.reponse), ['Au point de collecte de Catégorie B.']);
  assert.deepEqual(questions(await categories('categorie-z'), 'dechets'), []);
});
