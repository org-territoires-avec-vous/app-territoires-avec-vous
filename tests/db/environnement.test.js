// API habitant de T15 : chaque commune reçoit SES données (code INSEE, point de
// la mairie), mises en cache par commune ; une source en panne ⇒ « indisponible ».
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { appeler } from './http.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesFictives } from '../fixtures/environnement.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(9301); const A = uid(9311); const B = uid(9312);
const HOTE = 'environnement.essai.invalid';
const sources = sourcesFictives({ 99932: { eau: () => ({ niveau: null, libelle: null, plusieurs_zones: true, lien: 'https://vigieau.gouv.fr' }), meteo: new Error('panne') } });

let pool; let serveur; let port;
async function nettoyer(c) {
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000931', 'Environnement', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude, departement) VALUES
                     ($1, $3, '99931', 'Env A', 'env-a', true, 'active', 47.8, 1.8, '99'), ($2, $3, '99932', 'Env B', 'env-b', true, 'active', 47.9, 1.7, '99')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/env-a/', $2, $3, 'provisoire'), ($1, '/env-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sources, envoyerMail: async () => {} }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

const lire = async (slug) => JSON.parse((await appeler(port, { hote: HOTE, chemin: `/${slug}/api/environnement` })).corps);

test('chaque commune est interrogée avec SES coordonnées et SON code INSEE', opts, async () => {
  const a = await lire('env-a');
  assert.equal(a.meteo.etat, 'ok');
  assert.equal(a.eau.donnees.libelle, 'alerte renforcée');
  assert.equal(a.vigilance.donnees.couleur, 'orange');
  assert.deepEqual(a.risques.donnees.risques, ['Inondation', 'Mouvement de terrain']);
  const b = await lire('env-b');
  assert.deepEqual(b.meteo, { etat: 'indisponible', source: 'Open-Meteo' }, 'source en panne : indisponible, aucune valeur');
  assert.equal(b.eau.donnees.plusieurs_zones, true);
  assert.equal(b.eau.donnees.lien, 'https://vigieau.gouv.fr');
  assert.deepEqual(new Set(sources.appels.map(([, insee]) => insee)), new Set(['99931', '99932']));
});

test('cache par commune : une seconde visite ne réinterroge pas les sources', opts, async () => {
  const n = sources.appels.length;
  await lire('env-a');
  await lire('env-b');
  // B : la météo en panne est gardée 5 minutes, les autres selon leur durée.
  assert.equal(sources.appels.length, n);
});

test('adresse inconnue : 404', opts, async () => {
  assert.equal((await appeler(port, { hote: HOTE, chemin: '/env-inconnue/api/environnement' })).status, 404);
});
