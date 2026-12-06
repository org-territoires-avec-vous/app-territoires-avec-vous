// Déchetteries (T16, BF-07) : la comcom gère ses sites, une mairie n’y touche
// pas, un territoire ne voit pas ceux d’un autre ; l’habitant voit d’abord le
// site le plus proche de SA mairie.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { appeler } from './http.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(9201); const T2 = uid(9202); const A = uid(9211); const B = uid(9212); const U = uid(9241);
const HOTE = 'dechetteries.essai.invalid';
const ADMINS = {
  territoire: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
  territoire2: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T2, commune_id: null },
  communeA: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
};
const TOUS_LES_JOURS = [1, 2, 3, 4, 5, 6, 7].map((jour) => ({ jour, ouverture: '00:00', fermeture: '23:59' }));
const site = (nom, latitude, longitude) => ({
  nom, adresse: `Route de ${nom}`, latitude, longitude, horaires_ete: TOUS_LES_JOURS, horaires_hiver: TOUS_LES_JOURS,
  bascule_ete: '04-01', bascule_hiver: '10-01', dechets_acceptes: ['Végétaux', 'Gravats'],
});

let pool; let serveur; let port;
async function nettoyer(c) {
  await c.query('DELETE FROM commune_preference WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM dechetterie WHERE territoire_id = ANY($1)', [[T, T2]]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000921', 'Déchets 1', true), ($2, '999000922', 'Déchets 2', true) ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
                     ($1, $3, '99921', 'Dechets A', 'dechets-a', true, 'active', 47.80, 1.80),
                     ($2, $3, '99922', 'Dechets B', 'dechets-b', true, 'active', 47.90, 2.20) ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'dechets-9241@essai.invalid', 'Admin déchets') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/dechets-a/', $2, $3, 'provisoire'), ($1, '/dechets-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerMail: async () => {},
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

const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => fetch(`http://127.0.0.1:${port}${chemin}`, {
  method: methode, headers: { 'x-essai': qui, 'content-type': 'application/json' }, ...(corps && { body: JSON.stringify(corps) }),
}).then(async (r) => ({ status: r.status, corps: await r.json() }));
const habitant = async (slug) => JSON.parse((await appeler(port, { hote: HOTE, chemin: `/${slug}/api/dechetteries` })).corps);

let ouest; let est;

test('la comcom crée ses sites ; l’habitant voit d’abord le plus proche de SA mairie', opts, async () => {
  const o = await admin('territoire', '/api/admin/territoire/dechetteries', site('Ouest', 47.81, 1.79));
  const e = await admin('territoire', '/api/admin/territoire/dechetteries', site('Est', 47.91, 2.21));
  assert.equal(o.status, 201);
  ouest = o.corps.id; est = e.corps.id;
  const a = await habitant('dechets-a');
  assert.deepEqual(a.dechetteries.map((d) => d.nom), ['Ouest', 'Est']);
  // Ouverte de 0 h à 23 h 59 : « ouverte », sauf pendant la dernière minute du jour.
  assert.equal(a.dechetteries[0].etat.ouverte, a.dechetteries[0].etat.aujourdhui.length > 0 && new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date()) !== '23:59');
  assert.deepEqual(a.dechetteries[0].dechets_acceptes, ['Végétaux', 'Gravats']);
  const b = await habitant('dechets-b');
  assert.deepEqual(b.dechetteries.map((d) => d.nom), ['Est', 'Ouest']);
});

test('déchetterie par défaut : choisie par la mairie, jamais celle d’un autre territoire', opts, async () => {
  const p = await admin('communeA', '/api/admin/preferences');
  assert.equal(p.corps.dechetterie_defaut, null);
  assert.deepEqual(p.corps.dechetteries.map((d) => d.nom), ['Est', 'Ouest']);
  assert.equal((await admin('communeA', '/api/admin/preferences', { dechetterie_defaut: est }, 'PUT')).status, 200);
  const a = await habitant('dechets-a');
  assert.equal(a.defaut, est, 'la page met en tête celle de la mairie');
  assert.deepEqual(a.dechetteries.map((d) => d.nom), ['Ouest', 'Est'], 'l’ordre reste celui de la distance');
  assert.equal((await habitant('dechets-b')).defaut, null, 'le choix de A ne vaut pas pour B');
  // Une déchetterie d’un autre territoire est « inconnue » (RLS), un texte quelconque refusé.
  const { corps: { id: ailleurs } } = await admin('territoire2', '/api/admin/territoire/dechetteries', site('Ailleurs', 47, 1));
  assert.equal((await admin('communeA', '/api/admin/preferences', { dechetterie_defaut: ailleurs }, 'PUT')).status, 400);
  assert.equal((await admin('communeA', '/api/admin/preferences', { dechetterie_defaut: 'x' }, 'PUT')).status, 400);
  // La base refuse aussi une FK hors territoire, même en contournant la route.
  await assert.rejects(enSuperAdmin(url, (c) => c.query('UPDATE commune_preference SET dechetterie_defaut = $1 WHERE commune_id = $2', [ailleurs, A])), /foreign key/);
  assert.equal((await admin('communeA', '/api/admin/preferences', { dechetterie_defaut: null }, 'PUT')).corps.dechetterie_defaut, null);
});

test('fermeture exceptionnelle : le site passe « fermée » avec son motif', opts, async () => {
  const aujourdhui = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date());
  const r = await admin('territoire', `/api/admin/territoire/dechetteries/${ouest}/fermetures`, { fermetures: [{ du: aujourdhui, au: aujourdhui, motif: 'Inventaire annuel' }] }, 'PUT');
  assert.equal(r.status, 200);
  const a = await habitant('dechets-a');
  assert.equal(a.dechetteries[0].nom, 'Ouest');
  assert.equal(a.dechetteries[0].etat.ouverte, false);
  assert.equal(a.dechetteries[0].etat.fermeture.motif, 'Inventaire annuel');
  await admin('territoire', `/api/admin/territoire/dechetteries/${ouest}/fermetures`, { fermetures: [] }, 'PUT');
});

test('modification, désactivation : un site inactif disparaît de l’accueil', opts, async () => {
  const r = await admin('territoire', `/api/admin/territoire/dechetteries/${est}`, { ...site('Est', 47.91, 2.21), actif: false }, 'PUT');
  assert.equal(r.status, 200);
  assert.deepEqual((await habitant('dechets-b')).dechetteries.map((d) => d.nom), ['Ouest']);
  assert.equal((await admin('territoire', `/api/admin/territoire/dechetteries/${est}`, { ...site('Est', 47.91, 2.21), bascule_ete: '99-99' }, 'PUT')).status, 400);
});

test('cloisonnement : une mairie n’écrit pas, un autre territoire ne voit ni ne modifie', opts, async () => {
  assert.equal((await admin('communeA', '/api/admin/territoire/dechetteries', site('Pirate', 47, 1))).status, 403);
  // La base elle-même refuse l’écriture d’une mairie, même en contournant la route.
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U }, (q) => q.query(
    `INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver)
     VALUES ($1, 'Pirate', 'x', 47, 1, '[]', '[]', '04-01', '10-01')`, [T],
  )), /row-level security/);
  const n = await withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U }, (q) => q.query(
    `UPDATE dechetterie SET nom = 'Pirate' WHERE id = $1`, [ouest]).then((x) => x.rowCount));
  assert.equal(n, 0);
  const autre = await admin('territoire2', '/api/admin/territoire/dechetteries');
  assert.deepEqual(autre.corps.dechetteries.map((d) => d.nom), ['Ailleurs'], 'seulement les siens');
  assert.equal((await admin('territoire2', `/api/admin/territoire/dechetteries/${ouest}`, site('Pirate', 47, 1), 'PUT')).status, 404);
});
