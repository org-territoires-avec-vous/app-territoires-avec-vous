// Services intercommunaux (T26, décision 0057) : l’intercommunalité seule
// saisit ; l’habitant ne voit une fiche que publiée, de son territoire, et
// ciblant sa commune (ou sans cible) ; MEL répond par l’entrée liée de la FAQ,
// masquée là où la fiche ne s’affiche pas ; un horaire garde sa date tant
// qu’il ne change pas ; archivée, la fiche et sa réponse disparaissent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(9451); const T2 = uid(9452);
const A = uid(9461); const B = uid(9462); const Z = uid(9463);
const U = uid(9491);
const HOTE = 'services.essai.invalid';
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
    await c.query('DELETE FROM service_territoire WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM domaine WHERE territoire_id = $1', [t]);
  }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000945', 'CC Services', true), ($2, '999000946', 'CC Ailleurs services', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
                     ($1, $4, '99946', 'Serv A', 'serv-a', true, 'active', 47.8, 1.7),
                     ($2, $4, '99947', 'Serv B', 'serv-b', true, 'active', 47.9, 1.8),
                     ($3, $5, '99948', 'Serv Z', 'serv-z', true, 'active', 47.0, 1.0)
                   ON CONFLICT (id) DO NOTHING`, [A, B, Z, T, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'services-9491@essai.invalid', 'Admin services') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/serv-a/', $2, $3, 'provisoire'), ($1, '/serv-b/', $2, $4, 'provisoire'), ($1, '/serv-z/', $5, $6, 'provisoire')`,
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
const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => http('127.0.0.1', chemin, { methode, corps, qui });
const enBase = (sql, p) => enSuperAdmin(url, (c) => c.query(sql, p).then((x) => x.rows));
const services = async (c) => (await habitant(c, 'api/services')).corps.services;

const LAEP = {
  nom: 'Lieu d’accueil enfants-parents (LAEP)', categorie: 'petite_enfance',
  description: 'Un lieu pour les enfants de moins de 6 ans et leurs parents.',
  telephone: '06 00 00 00 00', email: 'laep@cc-services.essai.invalid', site: 'https://cc-services.essai.invalid/laep',
  lieux: [{ libelle: 'Maison de l’enfance, Serv B', latitude: 47.9, longitude: 1.8 }, { libelle: 'Itinérant', itinerant: true }],
  communes: [A], statut: 'publiee',
};
let idLaep; let idEmploi;

test('une mairie ne saisit ni ne lit les services ; refus de validation', opts, async () => {
  assert.equal((await admin('A', '/api/admin/territoire/services')).status, 403);
  assert.equal((await admin('A', '/api/admin/territoire/services', LAEP)).status, 403);
  for (const [corps, motif] of [
    [{ ...LAEP, nom: '' }, /nom/], [{ ...LAEP, categorie: 'crèche' }, /catégorie/], [{ ...LAEP, lieux: [] }, /lieux/],
    [{ ...LAEP, site: 'http://non-chiffre.invalid' }, /https/], [{ ...LAEP, email: 'pas une adresse' }, /e-mail/],
    [{ ...LAEP, lieux: [{ libelle: 'X', latitude: 47 }] }, /ensemble/], [{ ...LAEP, lieux: [{ itinerant: true, latitude: 47, longitude: 1 }] }, /itinérant/],
    [{ ...LAEP, communes: [Z] }, /hors du territoire/],
  ]) {
    const r = await admin('T', '/api/admin/territoire/services', corps);
    assert.equal(r.status, 400, JSON.stringify(corps));
    assert.match(r.corps.erreur, motif);
  }
  // En base : une mairie n’écrit pas une fiche, même par la RLS.
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U },
    (q) => q.query(`INSERT INTO service_territoire (territoire_id, nom, categorie, description) VALUES ($1, 'Pirate', 'autre', '')`, [T])), /row-level security/);
  assert.equal((await enBase('SELECT count(*)::int AS n FROM service_territoire WHERE territoire_id = $1', [T]))[0].n, 0);
});

test('l’intercommunalité crée une fiche ciblant A ; journalisée ; l’autre territoire ne la voit pas', opts, async () => {
  const r = await admin('T', '/api/admin/territoire/services', LAEP);
  assert.equal(r.status, 201, JSON.stringify(r.corps));
  idLaep = r.corps.id;
  const e = await admin('T', '/api/admin/territoire/services', {
    nom: 'Point emploi', categorie: 'emploi_demarches', description: 'Offres et accompagnement.',
    lieux: [{ libelle: 'Siège de la CC' }], horaires: 'Lundi et jeudi, 9 h – 12 h', statut: 'publiee',
  });
  assert.equal(e.status, 201);
  idEmploi = e.corps.id;
  const l = await admin('T', '/api/admin/territoire/services');
  assert.deepEqual(l.corps.services.map((s) => s.nom).sort(), ['Lieu d’accueil enfants-parents (LAEP)', 'Point emploi']);
  assert.deepEqual(l.corps.services.find((s) => s.id === idLaep).communes, [A]);
  assert.deepEqual((await admin('T2', '/api/admin/territoire/services')).corps.services, []);
  assert.equal((await admin('T2', `/api/admin/territoire/services/${idLaep}`, LAEP, 'PUT')).status, 404);
  assert.equal((await admin('T2', `/api/admin/territoire/services/${idLaep}/statut`, { statut: 'archivee' })).status, 404);
  const j = await enBase(`SELECT action FROM journal_admin WHERE territoire_id = $1 AND action LIKE 'service.%' AND cible = $2`, [T, idLaep]);
  assert.deepEqual(j.map((x) => x.action), ['service.creer']);
});

test('habitant : fiche ciblée visible en A seulement, distances par lieu, horaires absents non inventés', opts, async () => {
  const a = await services('serv-a');
  // Par catégorie (emploi et démarches, puis petite enfance), puis par nom.
  assert.deepEqual(a.map((s) => s.nom), ['Point emploi', 'Lieu d’accueil enfants-parents (LAEP)']);
  const laep = a.find((s) => s.id === idLaep);
  assert.ok(laep);
  assert.equal(laep.horaires, null);
  assert.equal(laep.horaires_maj_le, null);
  assert.equal(laep.lieux[0].libelle, 'Maison de l’enfance, Serv B');
  assert.ok(laep.lieux[0].distance_km > 13 && laep.lieux[0].distance_km < 14, String(laep.lieux[0].distance_km));
  assert.deepEqual([laep.lieux[1].itinerant, laep.lieux[1].distance_km], [true, null]);
  const emploi = a.find((s) => s.id === idEmploi);
  assert.equal(emploi.horaires, 'Lundi et jeudi, 9 h – 12 h');
  assert.ok(emploi.horaires_maj_le);
  assert.equal(emploi.lieux[0].distance_km, null, 'sans coordonnées, pas de distance');
  // B : la fiche ciblée A n’apparaît pas ; Z (autre territoire) : rien.
  assert.deepEqual((await services('serv-b')).map((s) => s.id), [idEmploi]);
  assert.deepEqual(await services('serv-z'), []);
  // Aucun champ interne (statut, auteur, cibles) ne sort.
  assert.deepEqual(Object.keys(laep).sort(), ['categorie', 'description', 'email', 'horaires', 'horaires_maj_le', 'id', 'lieux', 'nom', 'site', 'telephone']);
});

test('MEL : la fiche répond par la FAQ du territoire, là où elle s’affiche seulement', opts, async () => {
  const a = (await habitant('serv-a', 'api/mel', { question: 'Où est le LAEP ?' })).corps;
  assert.equal(a.origine, 'faq');
  assert.match(a.reponse, /^Lieu d’accueil enfants-parents \(LAEP\) est un service de CC Services\./);
  assert.match(a.reponse, /Les jours et horaires ne sont pas indiqués ici : renseignez-vous auprès du service\./);
  assert.match(a.reponse, /Page du service : https:\/\/cc-services\.essai\.invalid\/laep$/m);
  assert.equal((await habitant('serv-a', 'api/mel', { question: 'lieu accueil enfants parents' })).corps.origine, 'faq');
  // B n’est pas ciblée : l’entrée liée lui est invisible.
  assert.notEqual((await habitant('serv-b', 'api/mel', { question: 'Où est le LAEP ?' })).corps.origine, 'faq');
  const e = (await habitant('serv-b', 'api/mel', { question: 'point emploi' })).corps;
  assert.equal(e.origine, 'faq');
  assert.match(e.reponse, /Horaires \(mis à jour le .+ 20\d\d\) : Lundi et jeudi, 9 h – 12 h/);
  // Une mairie lit l’entrée du territoire, ne la modifie pas.
  const [f] = await enBase('SELECT id FROM faq_entree WHERE service_id = $1', [idLaep]);
  const { rowCount } = await withContext(pool, { role: 'admin_commune', territoire: T, commune: A, utilisateur: U },
    (q) => q.query(`UPDATE faq_entree SET reponse = 'pirate' WHERE id = $1`, [f.id]));
  assert.equal(rowCount, 0);
});

test('modifier : la date des horaires ne bouge que s’ils changent ; la FAQ suit', opts, async () => {
  const corps = { nom: 'Point emploi', categorie: 'emploi_demarches', description: 'Offres et accompagnement, ateliers CV.',
    lieux: [{ libelle: 'Siège de la CC' }], horaires: 'Lundi et jeudi, 9 h – 12 h', statut: 'publiee' };
  const [avant] = await enBase('SELECT horaires_maj_le FROM service_territoire WHERE id = $1', [idEmploi]);
  assert.equal((await admin('T', `/api/admin/territoire/services/${idEmploi}`, corps, 'PUT')).status, 200);
  const [pareil] = await enBase('SELECT horaires_maj_le FROM service_territoire WHERE id = $1', [idEmploi]);
  assert.equal(pareil.horaires_maj_le.getTime(), avant.horaires_maj_le.getTime());
  assert.match((await enBase('SELECT reponse FROM faq_entree WHERE service_id = $1', [idEmploi]))[0].reponse, /ateliers CV/);
  await admin('T', `/api/admin/territoire/services/${idEmploi}`, { ...corps, horaires: 'Mardi, 14 h – 17 h' }, 'PUT');
  const [change] = await enBase('SELECT horaires_maj_le FROM service_territoire WHERE id = $1', [idEmploi]);
  assert.ok(change.horaires_maj_le > avant.horaires_maj_le);
  await admin('T', `/api/admin/territoire/services/${idEmploi}`, { ...corps, horaires: null }, 'PUT');
  const [sans] = await enBase('SELECT horaires, horaires_maj_le FROM service_territoire WHERE id = $1', [idEmploi]);
  assert.deepEqual([sans.horaires, sans.horaires_maj_le], [null, null]);
});

test('brouillon et archivée : ni écran ni réponse de MEL ; republiée, elle revient', opts, async () => {
  for (const statut of ['brouillon', 'archivee']) {
    assert.equal((await admin('T', `/api/admin/territoire/services/${idLaep}/statut`, { statut })).status, 200);
    assert.equal((await services('serv-a')).some((s) => s.id === idLaep), false, statut);
    assert.notEqual((await habitant('serv-a', 'api/mel', { question: 'Où est le LAEP ?' })).corps.origine, 'faq', statut);
    assert.equal((await enBase('SELECT active FROM faq_entree WHERE service_id = $1', [idLaep]))[0].active, false);
  }
  assert.equal((await admin('T', `/api/admin/territoire/services/${idLaep}/statut`, { statut: 'publiee' })).status, 200);
  assert.ok((await services('serv-a')).some((s) => s.id === idLaep));
  assert.equal((await admin('T', `/api/admin/territoire/services/${idLaep}/statut`, { statut: 'supprimee' })).status, 400);
});

test('base : une fiche ne cible pas une commune d’un autre territoire ; un horaire porte sa date', opts, async () => {
  await assert.rejects(enBase('INSERT INTO service_cible (service_id, territoire_id, commune_id) VALUES ($1, $2, $3)', [idLaep, T, Z]), /foreign key/);
  await assert.rejects(enBase(`UPDATE service_territoire SET horaires = 'x', horaires_maj_le = NULL WHERE id = $1`, [idLaep]), /check/);
});
