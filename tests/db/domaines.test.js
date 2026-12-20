// Domaine propre d’une commune (décision 0080) : enregistré par le super-admin,
// il sert la commune à la racine, autorise son certificat, et ne se vole pas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { appeler } from './http.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { ajouterDomainePropre, RefusDomaine } from '../../lib/domaines.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(7901); const A = uid(7911); const B = uid(7912); const SUPER = uid(7921);
const HA = 'app.domaine-a.test';
let pool; let serveur; let port; let app;

// Le journal d’administration est en ajout seul (tav_app n’y efface rien) :
// on compte les entrées au lieu de les nettoyer.
async function nettoyer(c) {
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (!url) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999007901', 'Territoire domaines', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
      ($1, $3, '97701', 'Domaine A', 'domaine-a', true, 'active'), ($2, $3, '97702', 'Domaine B', 'domaine-b', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom, actif) VALUES ($1, 'super-domaines-7921@exemple.test', 'Super', true) ON CONFLICT (id) DO NOTHING`, [SUPER]);
  });
  pool = creerPool(url);
  app = construireApp({ pool, sourcesFiche: sourcesHorsLigne, hotePlateforme: 'plateforme-domaines.test' });
  serveur = app.listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (!url) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

const ajouter = (o) => withContext(pool, { role: 'super_admin', utilisateur: SUPER }, (q) => ajouterDomainePropre(q, { hotePlateforme: 'plateforme-domaines.test', ...o }));

test('avant : l’adresse réelle ne sert rien, aucun certificat', opts, async () => {
  assert.equal((await appeler(port, { hote: HA, chemin: '/' })).status, 404);
  assert.equal((await appeler(port, { hote: 'x', chemin: `/tls/autorise?domain=${HA}` })).status, 404);
});

const journal = () => enSuperAdmin(url, (c) => c.query(
  `SELECT count(*)::int AS n FROM journal_admin WHERE territoire_id = $1 AND commune_id = $2 AND utilisateur_id = $3 AND action = 'commune.domaine_propre' AND detail = $4`,
  [T, A, SUPER, JSON.stringify({ hote: HA })],
).then((x) => x.rows[0].n));

test('enregistré : la commune à la racine, certificat autorisé, journalisé ; rejouer ne change rien', opts, async () => {
  const avant = await journal();
  assert.deepEqual(await ajouter({ hote: 'App.Domaine-A.test.', commune: 'domaine-a' }), { cree: true, hote: HA, commune: 'Domaine A' });
  // Le « inconnu » du test précédent est en cache 60 s (lib/resolution.js) : le
  // service redémarre après un ajout (scripts/ajouter-domaine.js le dit).
  app.locals.resoudre.vider();
  const r = await appeler(port, { hote: HA, chemin: '/' });
  assert.equal(r.status, 200);
  assert.match(r.corps, /Domaine A/);
  assert.equal((await appeler(port, { hote: 'x', chemin: `/tls/autorise?domain=${HA}` })).status, 200);
  assert.deepEqual(await ajouter({ hote: HA, commune: 'domaine-a' }), { cree: false, hote: HA, commune: 'Domaine A' });
  assert.equal(await journal(), avant + 1, 'une entrée au journal, pas deux');
});

test('refus : hôte d’une autre commune, hôte invalide, hôte de la plateforme, commune inconnue', opts, async () => {
  await assert.rejects(ajouter({ hote: HA, commune: 'domaine-b' }), (e) => e instanceof RefusDomaine && /autre commune/.test(e.message));
  for (const hote of ['https://app.domaine-b.test', 'app.domaine-b.test/chemin', 'localhost', '']) {
    await assert.rejects(ajouter({ hote, commune: 'domaine-b' }), RefusDomaine, hote);
  }
  await assert.rejects(ajouter({ hote: 'plateforme-domaines.test', commune: 'domaine-b' }), /plateforme/);
  await assert.rejects(ajouter({ hote: 'app.inconnue.test', commune: 'inconnue-xyz' }), /commune inconnue/);
  // Hôte portant des adresses provisoires (ex. celui de la plateforme, même sans
  // PLATFORM_ADMIN_HOST connu) : jamais l’hôte d’une seule commune.
  await enSuperAdmin(url, (c) => c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('hote-partage.test', '/domaine-b/', $1, $2, 'provisoire')`, [T, B]));
  await assert.rejects(withContext(pool, { role: 'super_admin', utilisateur: SUPER }, (q) => ajouterDomainePropre(q, { hote: 'hote-partage.test', commune: 'domaine-a' })), /provisoires/);
  assert.equal((await appeler(port, { hote: HA, chemin: '/' })).status, 200, 'toujours A');
});

test('hors rôle super-admin : la base refuse l’écriture', opts, async () => {
  await assert.rejects(withContext(pool, { role: 'admin_commune', territoire: T, commune: B }, (q) => ajouterDomainePropre(q, { hote: 'app.domaine-b.test', commune: 'domaine-b' })));
});
