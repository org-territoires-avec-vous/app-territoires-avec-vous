// Alertes météo (décision 0093) : niveau choisi, département de la commune, une
// seule fois par alerte. Service push et flux Météo-France simulés.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { creerPool, avantContexte, withContext } from '../../db/contexte.js';
import { tacheVigilance, chargeVigilance } from '../../lib/vigilance-push.js';
import { construireApp } from '../../app.js';
import { sourcesFictives } from '../fixtures/environnement.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T1 = uid(9301); const T2 = uid(9302);
const A = uid(9311); const B = uid(9312); const C = uid(9313);
// Départements propres à ce test : A et C dans le 991, B (même territoire que A) dans le 992.
const D1 = '991'; const D2 = '992';
const MAINTENANT = new Date('2026-12-05T10:00:00Z');
const alerte = (level, plus = {}) => ({ level, color_label: { 1: 'vert', 2: 'jaune', 3: 'orange', 4: 'rouge' }[level], phenomenon_id: 3, phenomenon_label: 'orages', start: '2026-12-05T08:00:00Z', end: '2026-12-05T18:00:00Z', ...plus });

let pool; let serveur; let base;
let parDep = {};
let envois = [];
const envoyerPush = async (a, charge) => {
  if (a.endpoint.includes('expire')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
  envois.push({ qui: a.endpoint.split('/').pop(), ...charge });
};
const sources = {
  alertesVigilance: true,
  vigilanceMat: async ({ departement }) => { const v = parDep[departement]; if (v instanceof Error) throw v; return v ?? null; },
  departement: async (d) => (d === D1 ? 'Département fictif' : Promise.reject(new Error('panne'))),
};
const tour = () => tacheVigilance(pool, envoyerPush, sources, { maintenant: MAINTENANT });
const recus = () => envois.map((e) => e.qui).sort();

async function nettoyer(c) {
  await c.query('DELETE FROM push_abonnement WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T1, T2]]);
  // Sans département : d’autres tâches (carburants) lisent ceux de toutes les communes servies.
  await c.query('UPDATE commune SET departement = NULL WHERE territoire_id = ANY($1)', [[T1, T2]]);
}
// La table n’est accessible que par fonction : une signature propre à chaque test remet l’état à neuf.
const oublier = () => avantContexte(pool, async (q) => { for (const d of [D1, D2]) await q.query('SELECT app.reserver_vigilance($1, $2)', [d, `essai-${Math.random()}`]); });

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000931', 'Territoire fictif alertes', true),
                     ($2, '999000932', 'Autre territoire alertes', true) ON CONFLICT (id) DO NOTHING`, [T1, T2]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, departement, fictive, statut) VALUES
                     ($1, $4, '99931', 'Alerte A', 'alerte-a', '${D1}', true, 'active'), ($2, $4, '99932', 'Alerte B', 'alerte-b', '${D2}', true, 'active'),
                     ($3, $5, '99933', 'Alerte C', 'alerte-c', '${D1}', true, 'active') ON CONFLICT (id) DO UPDATE SET departement = EXCLUDED.departement`, [A, B, C, T1, T2]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('localhost', '/alerte-a/', $1, $2, 'provisoire')`, [T1, A]);
    const ab = (t, com, nom, niveau) => c.query(`INSERT INTO push_abonnement (territoire_id, commune_id, endpoint, cle_p256dh, cle_auth, ma_commune, mon_territoire, vigilance_min)
      VALUES ($1, $2, $3, 'p', 'a', false, false, $4)`, [t, com, `https://push.essai.invalid/${nom}`, niveau]);
    await ab(T1, A, 'a-jaune', 2); await ab(T1, A, 'a-rouge', 4); await ab(T1, A, 'a-sans', null); await ab(T1, A, 'a-expire', 2);
    await ab(T1, B, 'b-jaune', 2); await ab(T2, C, 'c-orange', 3);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, clePush: 'cle', sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesFictives() }).listen(0);
  base = `http://localhost:${serveur.address().port}/alerte-a/`;
});
beforeEach(async () => { if (opts.skip) return; envois = []; parDep = {}; await oublier(); });
after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections(); serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

test('orange : jaune et orange prévenus, dans tous les territoires du département ; ni rouge, ni autre département, ni non abonné', opts, async () => {
  parDep = { [D1]: alerte(3) };
  await tour();
  assert.deepEqual(recus(), ['a-jaune', 'c-orange']);
  assert.equal(envois[0].titre, '🟠 Vigilance orange — Département fictif');
  assert.match(envois[0].corps, /^Orages · Fin samedi 5 décembre/);
  assert.equal(envois[0].ecran, 'meteo');
  const { rows: [x] } = await enSuperAdmin(url, (c) => c.query(`SELECT echec_le FROM push_abonnement WHERE endpoint LIKE '%/a-expire'`));
  assert.ok(x.echec_le, 'expiré : marqué, jamais supprimé');
});

test('une alerte inchangée ne part qu’une fois, même à deux instances ; un changement la renvoie', opts, async () => {
  parDep = { [D1]: alerte(2) };
  await Promise.all([tour(), tour()]);
  assert.deepEqual(recus(), ['a-jaune']);
  // Le début avance : même alerte.
  parDep = { [D1]: alerte(2, { start: '2026-12-05T09:30:00Z' }) };
  await tour();
  assert.equal(envois.length, 1);
  envois = []; parDep = { [D1]: alerte(4) };
  await tour();
  assert.deepEqual(recus(), ['a-jaune', 'a-rouge', 'c-orange']);
});

test('vert, département absent ou en panne : rien ; la panne d’un département ne bloque pas l’autre', opts, async () => {
  parDep = { [D1]: alerte(1) };
  await tour();
  assert.equal(envois.length, 0);
  parDep = { [D1]: new Error('flux en panne'), [D2]: alerte(2) };
  await tour();
  assert.deepEqual(recus(), ['b-jaune']);
  assert.match(envois[0].titre, /— département 992$/);
});

test('sans clé push ou sans flux : rien', opts, async () => {
  parDep = { [D1]: alerte(4) };
  assert.deepEqual(await tacheVigilance(pool, null, sources), []);
  assert.deepEqual(await tacheVigilance(pool, envoyerPush, { ...sources, alertesVigilance: false }), []);
  assert.equal(envois.length, 0);
});

test('alerte à venir : le début est annoncé', () => {
  const c = chargeVigilance(alerte(3, { start: '2026-12-05T14:00:00Z' }), 'X', MAINTENANT);
  assert.match(c.corps, /Début samedi 5 décembre.*15:00 · Fin samedi 5 décembre.*19:00/);
});

test('api : niveau enregistré, refusé hors 2 à 4, effacé au désabonnement ; disponibilité annoncée', opts, async () => {
  const post = (chemin, corps) => fetch(base + chemin, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
  const endpoint = 'https://push.essai.invalid/api';
  const sub = (vigilance) => ({ endpoint, keys: { p256dh: 'BCle', auth: 'auth' }, ma_commune: false, mon_territoire: false, vigilance });
  const niveau = () => enSuperAdmin(url, async (c) => (await c.query('SELECT vigilance_min FROM push_abonnement WHERE endpoint = $1', [endpoint])).rows[0]?.vigilance_min);
  assert.equal((await (await fetch(`${base}api/push/cle`)).json()).vigilance, true);
  for (const v of [1, 5, '3', true]) assert.equal((await post('api/push/abonnement', sub(v))).status, 400);
  assert.equal((await post('api/push/abonnement', sub(3))).status, 200);
  assert.equal(await niveau(), 3);
  assert.equal((await post('api/push/desabonnement', { endpoint })).status, 200);
  assert.equal(await niveau(), null);
});

test('cloisonnement : fonctions muettes et table fermée dans un contexte d’habitant ou d’admin', opts, async () => {
  for (const ctx of [{ role: 'public', territoire: T1, commune: A }, { role: 'admin_commune', territoire: T1, commune: A }]) {
    await withContext(pool, ctx, async (q) => {
      assert.equal((await q.query('SELECT * FROM app.vigilance_a_suivre()')).rows.length, 0);
      assert.equal((await q.query(`SELECT app.reserver_vigilance('991', 'x') AS ok`)).rows[0].ok, false);
    });
    await assert.rejects(withContext(pool, ctx, (q) => q.query('SELECT * FROM vigilance_envoi')), { code: '42501' });
  }
});
