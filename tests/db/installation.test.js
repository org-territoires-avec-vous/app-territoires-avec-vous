// Compteur d’installations (décision 0033, comme MAT) : l’application installée
// déclare sa première ouverture ; le nombre s’affiche dans l’entête de SA
// commune seulement ; A ne compte jamais pour B.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { appeler } from './http.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(8101); const A = uid(8111); const B = uid(8112);
const HOTE = 'installation.essai.invalid';

let pool; let serveur; let port;
const nettoyer = async (c) => {
  await c.query('DELETE FROM commune_installation WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
};

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000811', 'Territoire Installation', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '98111', 'Installation A', 'installation-a', true, 'active'), ($2, $3, '98112', 'Installation B', 'installation-b', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/installation-a/', $2, $3, 'provisoire'), ($1, '/installation-b/', $2, $4, 'provisoire')`, [HOTE, T, A, B]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, sourcesFiche: sourcesHorsLigne, limiteSignalements: { max: 3, fenetreMs: 60_000 } }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

const poster = (slug) => appeler(port, { hote: HOTE, chemin: `/${slug}/api/installation`, methode: 'POST' });
const page = async (slug) => (await appeler(port, { hote: HOTE, chemin: `/${slug}/` })).corps;

test('aucune installation : rien d’affiché (pas de zéro inventé)', opts, async () => {
  assert.doesNotMatch(await page('installation-a'), /ont installé/);
});

test('A compte deux installations, B aucune ; affichage dans l’entête de A seulement', opts, async () => {
  assert.equal(JSON.parse((await poster('installation-a')).corps).nombre, 1);
  assert.equal(JSON.parse((await poster('installation-a')).corps).nombre, 2);
  assert.match(await page('installation-a'), /2 habitants ont installé l’application/);
  assert.doesNotMatch(await page('installation-b'), /ont installé/);
  const n = await enSuperAdmin(url, (c) => c.query('SELECT commune_id, nombre FROM commune_installation WHERE territoire_id = $1', [T]).then((r) => r.rows));
  assert.deepEqual(n, [{ commune_id: A, nombre: 2 }]);
});

test('limite par adresse IP : au-delà, 429 et rien de compté', opts, async () => {
  assert.equal((await poster('installation-a')).status, 200);
  assert.equal((await poster('installation-a')).status, 429);
  assert.match(await page('installation-a'), /3 habitants/);
});

// Décision 0078 : le compteur est en base. Une seconde instance (un autre
// serveur, même base) voit la limite atteinte par la première — en mémoire,
// elle repartait de zéro et chaque instance multipliait la limite.
test('limite partagée entre instances : la seconde refuse aussi', opts, async () => {
  const autre = construireApp({ pool, sourcesFiche: sourcesHorsLigne, limiteSignalements: { max: 3, fenetreMs: 60_000 } }).listen(0);
  try {
    const r = await appeler(autre.address().port, { hote: HOTE, chemin: '/installation-a/api/installation', methode: 'POST' });
    assert.equal(r.status, 429);
  } finally {
    autre.closeAllConnections();
    autre.close();
  }
});
