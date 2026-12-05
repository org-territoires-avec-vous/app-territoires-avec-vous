// Import du référentiel EPCI (T06) : création, second import sans doublon,
// données officielles verrouillées pour les admins.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { urlBase, poserContexte } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { importerEpci } from '../../lib/referentiel.js';
import { recupererEpci } from '../../lib/geo.js';
import { SIREN_FICTIF, EPCI, COMMUNES, fauxFetch } from '../fixtures/geo-epci.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
let pool;

before(() => { if (url) pool = creerPool(url); });
after(async () => { await pool?.fermer(); });

const lireCommunes = () => enSuperAdmin(url, (c) => c.query(
  `SELECT c.code_insee, c.nom, c.slug, c.codes_postaux, c.population, c.latitude::float, c.longitude::float,
          c.departement, c.statut, c.territoire_id
     FROM commune c JOIN territoire t ON t.id = c.territoire_id
    WHERE t.siren = $1 ORDER BY c.code_insee`, [SIREN_FICTIF]).then((r) => r.rows));

test('à partir d’un SIREN : territoire et communes créés avec les données officielles', opts, async () => {
  const d = await recupererEpci(SIREN_FICTIF, { fetch: fauxFetch() });
  const bilan = await importerEpci(pool, d, { fictif: true });
  assert.equal(bilan.creees.length + bilan.mises_a_jour.length, 3);
  assert.deepEqual(bilan.conflits, []);
  const cs = await lireCommunes();
  assert.equal(cs.length, 3);
  const m = cs[0];
  assert.deepEqual(
    { code_insee: m.code_insee, nom: m.nom, slug: m.slug, codes_postaux: m.codes_postaux, population: m.population, latitude: m.latitude, longitude: m.longitude, departement: m.departement.trim() },
    { code_insee: '99601', nom: 'Mézières-fictive-lez-Val', slug: 'mezieres-fictive-lez-val', codes_postaux: ['99370'], population: 1102, latitude: 47.8121, longitude: 1.8012, departement: '99' },
  );
  assert.equal(cs[2].latitude, null, 'mairie inconnue : NULL');
});

test('second import : aucun doublon, données officielles mises à jour, statut et adresse conservés', opts, async () => {
  const [avant] = await lireCommunes();
  await enSuperAdmin(url, (c) => c.query(`UPDATE commune SET statut = 'en_arrivee' WHERE code_insee = '99601'`));
  const modifiees = COMMUNES.map((c) => (c.code === '99601' ? { ...c, population: 1150, codesPostaux: ['99370', '99371'] } : c));
  const d = await recupererEpci(SIREN_FICTIF, { fetch: fauxFetch({ epci: { ...EPCI, nom: 'CC fictive du Val (renommée)' }, communes: modifiees }) });
  const bilan = await importerEpci(pool, d, { fictif: true });
  assert.deepEqual(bilan.creees, []);
  assert.deepEqual(bilan.mises_a_jour, ['99601', '99602', '99603']);
  const cs = await lireCommunes();
  assert.equal(cs.length, 3);
  assert.equal(cs[0].population, 1150);
  assert.deepEqual(cs[0].codes_postaux, ['99370', '99371']);
  assert.equal(cs[0].statut, 'en_arrivee', 'le statut n’est pas le référentiel');
  assert.equal(cs[0].slug, avant.slug);
  const { rows } = await enSuperAdmin(url, (c) => c.query('SELECT count(*)::int AS n, min(nom) AS nom FROM territoire WHERE siren = $1', [SIREN_FICTIF]));
  assert.deepEqual(rows[0], { n: 1, nom: 'CC fictive du Val (renommée)' });
});

test('commune déjà rattachée à un autre territoire : signalée, jamais déplacée', opts, async () => {
  const autre = { siren: '999000602', nom: 'Autre CC fictive', communes: [{ ...(await recupererEpci(SIREN_FICTIF, { fetch: fauxFetch() })).communes[1] }] };
  const bilan = await importerEpci(pool, autre, { fictif: true });
  assert.deepEqual(bilan.conflits, ['99602']);
  const cs = await lireCommunes();
  assert.equal(cs.length, 3);
});

test('données officielles : aucun admin ne les modifie ; l’admin du territoire change le statut', opts, async () => {
  const [c] = await lireCommunes();
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const essayer = async (ctx, sql) => {
      await client.query('BEGIN');
      try {
        await poserContexte(client, ctx);
        return await client.query(sql, [c.code_insee]);
      } finally {
        await client.query('ROLLBACK');
      }
    };
    const terr = { role: 'admin_territoire', territoire: c.territoire_id };
    const comm = { role: 'admin_commune', territoire: c.territoire_id, commune: uid(1) };
    for (const champ of ['population = 1', 'nom = \'Autre\'', 'latitude = 0', 'codes_postaux = \'{}\'', 'code_insee = \'99699\'']) {
      await assert.rejects(essayer(terr, `UPDATE commune SET ${champ} WHERE code_insee = $1`), { code: '42501' }, champ);
    }
    assert.equal((await essayer(comm, 'UPDATE commune SET population = 1 WHERE code_insee = $1')).rowCount, 0);
    assert.equal((await essayer(terr, `UPDATE commune SET statut = 'active' WHERE code_insee = $1`)).rowCount, 1);
  } finally {
    await client.end();
  }
});

test('API : l’import est réservé au super-admin et passe par le référentiel', opts, async () => {
  const roles = {
    super_admin: { utilisateur_id: uid(6001), role: 'super_admin' },
    admin_territoire: { utilisateur_id: uid(6001), role: 'admin_territoire', territoire_id: uid(6002) },
    admin_commune: { utilisateur_id: uid(6001), role: 'admin_commune', territoire_id: uid(6002), commune_id: uid(6003) },
  };
  const app = construireApp({
    pool,
    hotePlateforme: '127.0.0.1',
    authentifier: async (req) => roles[req.get('x-essai-role')] ?? null,
    recupererEpci: (siren) => recupererEpci(siren, { fetch: fauxFetch() }),
  });
  const serveur = app.listen(0);
  const appel = (role, siren = SIREN_FICTIF) => fetch(`http://127.0.0.1:${serveur.address().port}/api/admin/referentiel/epci/${siren}`, {
    method: 'POST', headers: { 'x-essai-role': role },
  });
  try {
    assert.equal((await appel('admin_commune')).status, 403);
    assert.equal((await appel('admin_territoire')).status, 403);
    assert.equal((await appel('super_admin', '12')).status, 400);
    assert.equal((await appel('super_admin', '999000699')).status, 502, 'référentiel en erreur : rien d’écrit');
    const r = await appel('super_admin');
    assert.equal(r.status, 200);
    const bilan = await r.json();
    assert.deepEqual(bilan.creees, []);
    assert.equal(bilan.mises_a_jour.length, 3);
  } finally {
    serveur.closeAllConnections();
    serveur.close();
  }
});
