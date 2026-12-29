// Fiabilité (décision 0094) : une source externe lente ne garde aucune connexion
// à la base ; une connexion coupée par la base n’arrête pas le processus.
import { execFile } from 'node:child_process';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente', timeout: 30_000 };
const T = uid(12001); const A = uid(12011); const B = uid(12012);
const HOTE = '127.0.0.1';

// Source externe : ne répond que lorsque le test le décide, et dit quand elle est appelée.
let appelee; let liberer; let attente;
const armer = () => {
  const appel = new Promise((ok) => { appelee = ok; });
  attente = new Promise((ok) => { liberer = ok; });
  return appel;
};
const lente = async () => { appelee(); await attente; throw new Error('source lente'); };

let pool; let serveur; let racine;
async function nettoyer(c) { await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]); }

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999120001', 'Fiabilité', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, departement) VALUES
                     ($1, $3, '98121', 'Fia A', 'fia-a', true, 'active', 47.8, 1.8, '99'), ($2, $3, '98122', 'Fia B', 'fia-b', true, 'active', 47.9, 1.7, '99')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/fia-a/', $2, $3, 'provisoire'), ($1, '/fia-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
  });
  // UNE connexion : la garder pendant un appel externe bloque tout le reste.
  pool = creerPool(url, { max: 1, connectionTimeoutMillis: 2000 });
  const sources = Object.fromEntries(['meteo', 'vigilance', 'risques', 'eau', 'cours_eau', 'nappe', 'prevision', 'vigilanceMat', 'air', 'departement'].map((n) => [n, lente]));
  serveur = construireApp({
    pool, trouverCommune: lente, sourcesFiche: { zoneAuPoint: lente }, sourcesEnvironnement: sources,
    envoyerMail: async () => {}, stockage: null,
  }).listen(0);
  racine = `http://${HOTE}:${serveur.address().port}/fia-a/`;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

const poster = (corps) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
const point = { latitude: 47.8, longitude: 1.8 };
for (const [chemin, requete, statut] of [
  ['api/signalements/commune?lat=47.8&lon=1.8', undefined, 503],
  ['api/autour', poster(point), 503],
  ['api/meteo', undefined, 503],
  ['api/environnement', undefined, 200],
  ['api/urbanisme', undefined, 200],
]) {
  test(`${chemin} : pendant l’appel externe, la connexion est rendue`, opts, async () => {
    const appel = armer();
    const enCours = fetch(racine + chemin, requete);
    try {
      await Promise.race([appel, enCours.then((r) => { throw new Error(`source jamais appelée (HTTP ${r.status})`); })]);
      assert.equal((await fetch(`${racine}api/publications`)).status, 200, 'le reste de l’application répond');
    } finally {
      liberer();
    }
    assert.equal((await enCours).status, statut);
  });
}

test('signaler dans une autre commune : une seule connexion à la fois', opts, async () => {
  assert.equal((await fetch(`${racine}api/signalements/categories?commune=${B}`)).status, 200);
});

test('page et scripts compressés par le serveur, contenu intact', opts, async () => {
  for (const chemin of ['', 'coquille.js']) {
    const lire = (encodage) => fetch(racine + chemin, { headers: { 'accept-encoding': encodage } });
    const nu = await lire('identity');
    assert.equal(nu.headers.get('content-encoding'), null);
    const texte = await nu.text();
    for (const e of ['br', 'gzip']) {
      const r = await lire(e);
      assert.equal(r.headers.get('content-encoding'), e, `${chemin || 'accueil'} en ${e}`);
      assert.equal(await r.text(), texte);
    }
  }
});

// Dans un VRAI processus : node:test rattrape les exceptions non gérées, et un
// serveur qui s’arrête y passerait pour un test réussi.
const COUPURE = `
import { setTimeout as attendre } from 'node:timers/promises';
import { avantContexte, creerPool } from ${JSON.stringify(new URL('../../db/contexte.js', import.meta.url).href)};
const pool = creerPool(process.env.DATABASE_URL, { max: 1 });
const autre = creerPool(process.env.DATABASE_URL, { max: 1 });
const pid = (q) => q.query('SELECT pg_backend_pid() AS pid').then((r) => r.rows[0].pid);
const couper = async (p) => {
  const { rows: [r] } = await avantContexte(autre, (q) => q.query('SELECT pg_terminate_backend($1) AS ok', [p]));
  if (!r.ok) throw new Error('connexion non coupée');
  await attendre(200);
};
let avant;
if (process.argv[1] === 'repos') {
  avant = await avantContexte(pool, pid);
  await couper(avant);
} else {
  const refus = await avantContexte(pool, async (q) => { avant = await pid(q); await couper(avant); await q.query('SELECT 1'); }).then(() => null, (e) => e);
  if (!refus) throw new Error('la transaction coupée devait échouer');
}
if ((await avantContexte(pool, pid)) === avant) throw new Error('connexion neuve attendue');
console.log('VIVANT');
await pool.fermer(); await autre.fermer();
`;
for (const [cas, nom] of [['repos', 'au repos'], ['prise', 'au milieu d’une transaction']]) {
  test(`connexion coupée par la base ${nom} : le processus continue, connexion neuve`, opts, async () => {
    const { code, sortie } = await new Promise((ok) => {
      execFile(process.execPath, ['--input-type=module', '-e', COUPURE, cas], { env: process.env, timeout: 20_000 },
        (e, stdout, stderr) => ok({ code: e ? e.code : 0, sortie: stdout + stderr }));
    });
    assert.equal(code, 0, sortie.slice(0, 600));
    assert.match(sortie, /VIVANT/);
  });
}
