// Supervision (T19, BF-50 à BF-52) : bouton d’anomalie (commune, page,
// capture) avec e-mail au super-admin ; mail quotidien unique ; alertes
// immédiates à clé, envoyées une seule fois ; base injoignable signalée.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool, avantContexte, withContext } from '../../db/contexte.js';
import { creerStockage } from '../../lib/s3.js';
import { demarrerFauxS3 } from '../fixtures/faux-s3.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';
import { rapport, envoyerRapport, creerVerificateur, creerSuivi } from '../../lib/supervision.js';
import { heureDeParis } from '../../lib/dechetteries.js';
import { releverTechnique } from '../../lib/mesures.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(8701); const A = uid(8711); const CAT = uid(8721); const SIG = uid(8731);
const S = uid(8741); const UA = uid(8742); const UT = uid(8743);
const ADMINS = {
  communeA: { utilisateur_id: UA, role: 'admin_commune', territoire_id: T, commune_id: A },
  territoire: { utilisateur_id: UT, role: 'admin_territoire', territoire_id: T, commune_id: null },
};
const SUPER = 'super-8741@essai.invalid';
const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(100, 1)]);
const mails = [];
let pool; let serveur; let base; let s3;

async function nettoyer(c) {
  await c.query('DELETE FROM anomalie WHERE auteur_id = ANY($1)', [[UA, UT]]);
  await c.query('DELETE FROM media WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM signalement WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM signalement_categorie WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM role_attribution WHERE utilisateur_id = $1', [S]);
}
const annuler = (cle) => avantContexte(pool, (q) => q.query('SELECT app.alerte_annuler($1)', [cle]));

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000871', 'Territoire supervision', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '98711', 'Supervision A', 'supervision-a', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, $4, 'Super'), ($2, 'sup-a-8742@essai.invalid', 'Admin A'), ($3, 'sup-t-8743@essai.invalid', 'Admin T')
                   ON CONFLICT (id) DO NOTHING`, [S, UA, UT, SUPER]);
    await c.query(`INSERT INTO role_attribution (utilisateur_id, role) VALUES ($1, 'super_admin')`, [S]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, ordre) VALUES ($1, $2, $3, 'Voirie', 1)`, [CAT, T, A]);
    await c.query(`INSERT INTO signalement (id, territoire_id, commune_id, categorie_id, description, cree_le) VALUES ($1, $2, $3, $4, 'Ancien', now() - interval '8 days')`, [SIG, T, A, CAT]);
  });
  s3 = await demarrerFauxS3();
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    stockage: creerStockage(s3.config), sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne,
    envoyerMail: async (m) => { mails.push(m); },
  }).listen(0);
  base = `http://127.0.0.1:${serveur.address().port}`;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await s3?.fermer();
  await enSuperAdmin(url, nettoyer);
});

const poster = (qui, chemin, corps) => fetch(base + chemin, { method: 'POST', headers: { 'x-essai': qui, 'content-type': 'application/json' }, body: JSON.stringify(corps) })
  .then(async (r) => ({ status: r.status, corps: await r.json() }));

test('anomalie depuis un espace communal : commune, page et capture, e-mail au super-admin', opts, async () => {
  const envoi = await poster('communeA', '/api/admin/fichiers/envoi', { usage: 'anomalie', type: 'image/webp', taille: WEBP.length });
  assert.equal(envoi.status, 200);
  assert.equal((await fetch(envoi.corps.url, { method: 'PUT', headers: envoi.corps.en_tetes, body: WEBP })).status, 200);
  mails.length = 0;
  const r = await poster('communeA', '/api/admin/anomalies', { type: 'bug', page: '/supervision-a/admin', description: 'Le bouton ne répond pas', capture_cle: envoi.corps.cle });
  assert.deepEqual(r, { status: 201, corps: { enregistree: true, capture: true, email: true } });
  const m = mails.find((x) => x.a.includes(SUPER));
  assert.ok(m, 'e-mail au super-admin');
  assert.match(m.texte, /Commune : Supervision A/);
  assert.match(m.texte, /Page : \/supervision-a\/admin/);
  assert.match(m.texte, /Capture : jointe/);
  const enBase = await enSuperAdmin(url, (c) => c.query(
    `SELECT a.commune_id, a.page, m.prive FROM anomalie a JOIN media m ON m.id = a.capture_media WHERE a.auteur_id = $1`, [UA],
  ).then((x) => x.rows));
  assert.deepEqual(enBase, [{ commune_id: A, page: '/supervision-a/admin', prive: true }]);
});

test('anomalie depuis l’espace du territoire : sans commune, capture refusée', opts, async () => {
  assert.equal((await poster('territoire', '/api/admin/anomalies', { type: 'amelioration', page: '/admin', description: 'Idée', capture_cle: 'x' })).status, 400);
  const r = await poster('territoire', '/api/admin/anomalies', { type: 'amelioration', page: '/admin', description: 'Idée pour le territoire' });
  assert.equal(r.status, 201);
  assert.match(mails.at(-1).texte, /Commune : aucune/);
  // L’admin de la commune ne lit pas les anomalies (super-admin seul).
  const lues = await fetch(`${base}/api/admin/plateforme/anomalies`, { headers: { 'x-essai': 'communeA' } });
  assert.equal(lues.status, 403);
});

test('rapport : usage de la commune, signalement en attente depuis plus de 7 jours, anomalies', opts, async () => {
  const r = await rapport(pool, { fictives: true, config: { budgetMistral: 10, limiteBaseMo: null, depot: null }, suivi: creerSuivi() });
  const c = r.communes.find((x) => x.id === A);
  assert.equal(c.signalements_attente_7j, 1);
  assert.equal(c.signalements, 0);
  assert.equal(r.tests.etat, 'non_configure');
  assert.equal(r.base.part, null, 'limite non configurée : aucune part inventée');
  assert.ok(r.base.taille_mo > 0);
  assert.ok(r.anomalies.some((a) => a.description === 'Le bouton ne répond pas' && a.commune === 'Supervision A' && a.capture));
  // Sans les communes fictives (production), la commune d’essai n’y est pas.
  assert.ok(!(await rapport(pool, { config: { depot: null }, suivi: creerSuivi() })).communes.some((x) => x.id === A));
});

test('mesures techniques : fichiers par commune, tables, un seul relevé par jour', opts, async () => {
  await releverTechnique(pool);
  assert.equal(await releverTechnique(pool), false, 'déjà relevé aujourd’hui');
  const { mesures: m } = await rapport(pool, { config: { depot: null }, suivi: creerSuivi() });
  const f = m.fichiers.par_commune.find((x) => x.commune_id === A);
  assert.deepEqual([f.nom, f.nombre, f.octets], ['Supervision A', 1, WEBP.length]);
  assert.ok(m.tables.length === 10 && m.tables[0].octets >= m.tables[9].octets && m.tables[9].octets > 0);
  assert.ok(m.memoire.octets > 0);
  const jour = heureDeParis(new Date()).date;
  assert.equal(m.releves.filter((x) => x.jour === jour).length, 1);
  assert.ok(m.releves.at(-1).base > 0);
});

test('relevés et sauvegardes : ni lus ni écrits hors du super-admin', opts, async () => {
  for (const ctx of [{ role: 'public', territoire: T, commune: A }, { role: 'admin_commune', territoire: T, commune: A, utilisateur: UA }, { role: 'admin_territoire', territoire: T, utilisateur: UT }]) {
    const n = await withContext(pool, ctx, (q) => q.query('SELECT (SELECT count(*) FROM releve_technique) + (SELECT count(*) FROM sauvegarde) AS n').then((r) => Number(r.rows[0].n)));
    assert.equal(n, 0, ctx.role);
    await assert.rejects(withContext(pool, ctx, (q) => q.query('INSERT INTO sauvegarde (lignes) VALUES (1)')), { code: '42501' });
    await assert.rejects(withContext(pool, ctx, (q) => q.query(`INSERT INTO releve_technique VALUES ('2000-01-01', 1, 0, 0)`)), { code: '42501' });
  }
  assert.equal((await fetch(`${base}/api/admin/plateforme/supervision`, { headers: { 'x-essai': 'communeA' } })).status, 403);
});

test('mail quotidien : à partir de 7 h (Paris), une seule fois par jour', opts, async () => {
  const maintenant = Date.now();
  const p = heureDeParis(new Date(maintenant));
  const matin = new Date(`${p.date}T05:00:00Z`).getTime(); // 6 h ou 7 h à Paris selon la saison
  await annuler(`rapport:${p.date}`);
  const envois = [];
  const envoyer = async (m) => { envois.push(m); };
  assert.equal(await envoyerRapport(pool, envoyer, { maintenant: new Date(`${p.date}T04:00:00Z`).getTime(), config: { depot: null } }), null, 'avant 7 h : rien');
  assert.ok(await envoyerRapport(pool, envoyer, { maintenant: Math.max(matin + 2 * 3600_000, maintenant), config: { depot: null } }));
  assert.equal(envois.length, 1);
  assert.ok(envois[0].a.includes(SUPER));
  assert.match(envois[0].texte, /Santé technique[\s\S]*Consommation face au budget[\s\S]*Usage par commune[\s\S]*plus de 7 jours/);
  assert.equal(await envoyerRapport(pool, envoyer, { maintenant: Math.max(matin + 3 * 3600_000, maintenant), config: { depot: null } }), null, 'déjà envoyé aujourd’hui');
  assert.equal(envois.length, 1);
});

test('alertes immédiates : Mistral à 80 %, base à 90 %, erreurs en rafale — une seule fois chacune', opts, async () => {
  // La seconde vérification a lieu 60 s plus tard : dans les deux dernières minutes
  // d’une heure, elle tomberait dans l’heure suivante (nouvelle clé « erreurs »,
  // nouvelle alerte, à juste titre). On recule donc avant ce passage.
  const ici = Date.now();
  const maintenant = ici % 3600_000 > 3480_000 ? ici - 180_000 : ici;
  const p = heureDeParis(new Date(maintenant));
  for (const cle of [`mistral-80:${p.date.slice(0, 7)}`, `base-90:${p.date}`, `erreurs:${p.date}T${p.heure.slice(0, 2)}`]) await annuler(cle);
  const s = creerSuivi();
  for (let i = 0; i < 10; i += 1) s.noterErreur(maintenant - 1000);
  const envois = [];
  const verifier = creerVerificateur({ envoyerMail: async (m) => { envois.push(m); }, config: { budgetMistral: 0, limiteBaseMo: 1, email: null }, suivi: s });
  assert.deepEqual((await verifier(pool, maintenant)).sort(), ['base', 'erreurs', 'mistral']);
  assert.ok(envois.every((m) => m.a.includes(SUPER) && m.sujet.startsWith('Alerte : ')));
  assert.deepEqual(await verifier(pool, maintenant + 60_000), [], 'déjà envoyées');
  assert.deepEqual(s.controlesDepuis(3600_000, maintenant + 60_000), { total: 2, echecs: 0 });
});

test('base injoignable : contrôle en échec, alerte à l’adresse de secours, une par heure', opts, async () => {
  const injoignable = creerPool('postgres://tav_app@127.0.0.1:1/aucune');
  const envois = [];
  const s = creerSuivi();
  const verifier = creerVerificateur({ envoyerMail: async (m) => { envois.push(m); }, config: { email: 'secours@essai.invalid', budgetMistral: null, limiteBaseMo: null }, suivi: s });
  assert.deepEqual(await verifier(injoignable, 0), ['base-injoignable']);
  assert.deepEqual(await verifier(injoignable, 60_000), []);
  assert.deepEqual(await verifier(injoignable, 3_700_000), ['base-injoignable']);
  assert.equal(envois[0].a, 'secours@essai.invalid');
  assert.deepEqual(s.controlesDepuis(86400_000, 3_700_000), { total: 3, echecs: 3 });
  await injoignable.fermer();
});
