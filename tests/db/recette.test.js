// Recette (T21, BT-08, décision 0032) : la base refuse toute donnée non fictive
// en recette ; la préparation refuse de passer en recette une base qui en
// contient ; l’amorçage crée adresses, communes ouvertes et admin du territoire,
// sans rien refaire au redémarrage ; l’hôte de la plateforme sert aussi les communes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { urlBase } from './aide.js';
import { enSuperAdmin } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { preparerBase } from '../../db/preparer.js';
import { amorcerRecette, lireServicesRecette } from '../../lib/recette.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';
import { REPONSE as PUBLIDATA } from '../fixtures/publidata-dechetteries.js';

const url = urlBase('DATABASE_URL');
const proprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url && proprietaire ? false : 'DATABASE_URL ou DATABASE_MIGRATOR_URL absente' };
const SIREN = '999000851'; const REEL = '999000859';
const EPCI = {
  siren: SIREN, nom: 'Territoire fictif de recette',
  communes: [
    { code_insee: '98851', nom: 'Recette Un', codes_postaux: [], population: 10, departement: '99', latitude: null, longitude: null },
    { code_insee: '98852', nom: 'Recette Deux', codes_postaux: [], population: 20, departement: '99', latitude: null, longitude: null },
  ],
};
const CONFIG = { siren: SIREN, hote: '127.0.0.1', communes: ['recette-un'], adminTerritoire: 'recette-t-8851@essai.invalid' };
let pool; let serveur; let base; let appels = 0;
const recupererEpci = async () => { appels += 1; return EPCI; };
const silence = () => {};

async function nettoyer(c) {
  await c.query(`DELETE FROM service_territoire WHERE territoire_id IN (SELECT id FROM territoire WHERE siren = $1)`, [SIREN]);
  await c.query(`DELETE FROM dechetterie WHERE territoire_id IN (SELECT id FROM territoire WHERE siren = $1)`, [SIREN]);
  await c.query(`DELETE FROM role_attribution WHERE territoire_id IN (SELECT id FROM territoire WHERE siren = $1)`, [SIREN]);
  await c.query(`DELETE FROM domaine WHERE territoire_id IN (SELECT id FROM territoire WHERE siren = $1)`, [SIREN]);
  await c.query(`UPDATE commune SET statut = 'importee' WHERE territoire_id IN (SELECT id FROM territoire WHERE siren = $1)`, [SIREN]);
  await c.query('DELETE FROM territoire WHERE siren = $1', [REEL]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, nettoyer);
  pool = creerPool(url);
  serveur = construireApp({ pool, hotePlateforme: '127.0.0.1', sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne }).listen(0);
  base = `http://127.0.0.1:${serveur.address().port}`;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
  await preparerBase({ url: proprietaire, environnement: 'developpement', journal: silence });
});

test('en recette, la base refuse territoire et commune non fictifs', opts, async () => {
  const c = new pg.Client({ connectionString: proprietaire });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.role', 'super_admin', true)`);
    await c.query(`INSERT INTO plateforme_environnement (nom) VALUES ('recette') ON CONFLICT (id) DO UPDATE SET nom = 'recette'`);
    await c.query('SAVEPOINT s');
    await assert.rejects(c.query(`INSERT INTO territoire (siren, nom) VALUES ($1, 'Réel')`, [REEL]), /données fictives uniquement \(territoire/);
    await c.query('ROLLBACK TO SAVEPOINT s');
    const { rows: [t] } = await c.query(`INSERT INTO territoire (siren, nom, fictif) VALUES ($1, 'Fictif', true) RETURNING id`, [REEL]);
    await c.query('SAVEPOINT t');
    await assert.rejects(c.query(`INSERT INTO commune (territoire_id, code_insee, nom, slug) VALUES ($1, '98859', 'Réelle', 'reelle-8859')`, [t.id]), /\(commune/);
    await c.query('ROLLBACK TO SAVEPOINT t');
    await assert.rejects(c.query(`UPDATE territoire SET fictif = false WHERE id = $1`, [t.id]), /données fictives uniquement/);
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }
  // tav_app ne lit ni n’écrit l’environnement : seule la fonction le donne.
  await assert.rejects(enSuperAdmin(url, (x) => x.query(`INSERT INTO plateforme_environnement (nom) VALUES ('production')`)), /permission denied/);
});

test('préparation : une base avec des données réelles ne passe pas en recette', opts, async () => {
  await enSuperAdmin(url, (c) => c.query(`INSERT INTO territoire (siren, nom) VALUES ($1, 'Réel')`, [REEL]));
  await assert.rejects(preparerBase({ url: proprietaire, environnement: 'recette', journal: silence }), /non fictifs en base, démarrage refusé/);
  await assert.rejects(preparerBase({ url: proprietaire, environnement: 'demo', journal: silence }), /APP_ENV/);
  await enSuperAdmin(url, (c) => c.query('DELETE FROM territoire WHERE siren = $1', [REEL]));
});

test('amorçage de la recette : adresses, commune ouverte, admin du territoire ; rejouable', opts, async () => {
  const r1 = await amorcerRecette(pool, CONFIG, { recupererEpci, journal: silence });
  assert.equal(r1.adresses, 2);
  assert.deepEqual(r1.ouvertes, ['recette-un']);
  const r2 = await amorcerRecette(pool, CONFIG, { recupererEpci, journal: silence });
  assert.deepEqual([r2.adresses, r2.ouvertes.length], [0, 0], 'rien de refait');
  assert.ok(appels <= 1, 'le référentiel n’est lu qu’à la création du territoire');
  const etat = await enSuperAdmin(url, async (c) => ({
    fictif: (await c.query('SELECT fictif FROM territoire WHERE siren = $1', [SIREN])).rows[0].fictif,
    roles: (await c.query(`SELECT r.role FROM role_attribution r JOIN utilisateur u ON u.id = r.utilisateur_id WHERE u.email = $1`, [CONFIG.adminTerritoire])).rows.map((x) => x.role),
  }));
  assert.deepEqual(etat, { fictif: true, roles: ['admin_territoire'] });

  // Un seul hôte : la commune ouverte sous son chemin, la console à la racine.
  const coquille = await fetch(`${base}/recette-un/`);
  assert.equal(coquille.status, 200);
  assert.match(await coquille.text(), /Recette Un/);
  assert.equal((await fetch(`${base}/recette-deux/`)).status, 404, 'commune encore importée : rien servi');
  const console = await fetch(`${base}/connexion`);
  assert.equal(console.status, 200);
  assert.doesNotMatch(await console.text(), /Recette Un/);
});

test('amorçage : déchetteries importées du widget, mises à jour au redémarrage ; une source en panne ne bloque rien', opts, async () => {
  const config = { ...CONFIG, dechetteries: 'https://widgets.publidata.io/X/waste_collections/253615/facilities/' };
  const services = [];
  const sourceDechetteries = async (s) => { services.push(s); return PUBLIDATA; };
  const r1 = await amorcerRecette(pool, config, { recupererEpci, sourceDechetteries, journal: silence });
  assert.deepEqual(services, ['253615']);
  assert.deepEqual(r1.dechetteries.crees, ['Déchetterie fictive A', 'Déchetterie fictive B']);
  assert.deepEqual(r1.dechetteries.refuses.map((x) => x.nom), ['Déchetterie fictive C'], 'refus nommé, jamais approximé');
  const r2 = await amorcerRecette(pool, config, { recupererEpci, sourceDechetteries, journal: silence });
  assert.deepEqual([r2.dechetteries.crees, r2.dechetteries.mis_a_jour.length], [[], 2], 'rejouable : mis à jour, pas dupliqué');
  const lignes = [];
  const r3 = await amorcerRecette(pool, config, {
    recupererEpci, sourceDechetteries: async () => { throw new Error('Publidata : HTTP 503'); }, journal: (l) => lignes.push(l),
  });
  assert.equal(r3.dechetteries, null);
  assert.ok(lignes.some((l) => /déchetteries non importées \(Publidata : HTTP 503\)/.test(l)), lignes.join('\n'));
  const n = await enSuperAdmin(url, (c) => c.query(
    'SELECT count(*)::int AS n FROM dechetterie d JOIN territoire t ON t.id = d.territoire_id WHERE t.siren = $1', [SIREN],
  ).then((x) => x.rows[0].n));
  assert.equal(n, 2, 'la panne ne retire rien');
});

test('service intercommunal d’essai : posé une fois avec son planning, jamais refait après l’intercommunalité', opts, async () => {
  const modeles = await lireServicesRecette();
  const services = modeles.map((m) => ({ ...m, siren: SIREN }));
  const amorcer = (s) => amorcerRecette(pool, CONFIG, { recupererEpci, services: s, journal: silence });
  assert.deepEqual((await amorcer(modeles)).services, [], 'un autre SIREN : rien');
  assert.deepEqual((await amorcer(services)).services, modeles.map((m) => m.nom));
  const r = await (await fetch(`${base}/recette-un/api/services`)).json();
  assert.equal(r.services.length, 1);
  assert.match(r.services[0].horaires, /janvier à avril 2027\nBeaugency/);
  assert.equal(r.services[0].lieux.length, 4);
  // Archivée et renommée par l’intercommunalité : elle ne revient pas.
  await enSuperAdmin(url, (c) => c.query(`UPDATE service_territoire SET statut = 'archivee', nom = 'Autre nom' WHERE territoire_id IN (SELECT id FROM territoire WHERE siren = $1)`, [SIREN]));
  assert.deepEqual((await amorcer(services)).services, []);
});
