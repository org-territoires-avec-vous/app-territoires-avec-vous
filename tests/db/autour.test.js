// « Autour de moi » partout et bandeau « Vous êtes à … » (décision 0075, T33).
// Les écrans du lieu (marchés, services, événements, déchetteries) mesurent
// leurs distances depuis une position arrondie ; le bandeau nomme la commune
// du point (serveur, geo.api.gouv.fr simulé ici) et ce qui est autour. Rien
// n’est enregistré ; une autre commune du territoire, une commune non servie
// ou hors du territoire ne donnent aucun lien ; une panne ne donne rien.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import pg from 'pg';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const urlProprietaire = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url && urlProprietaire ? false : 'DATABASE_URL ou DATABASE_MIGRATOR_URL absente' };

const T = uid(8501); const T2 = uid(8502);
const A = uid(8511); const B = uid(8512); const N = uid(8513); const Z = uid(8514);
const HOTE = 'autour.essai.invalid';
// Mairie de A (47,80 ; 1,70), mairie de B (47,95 ; 1,95) : 25 km environ,
// au-delà du rayon de A (15 km). « Ici » = un point de B, que rien ne contient en base.
const ICI = { latitude: 47.9412, longitude: 1.9389 };
const TOUS_LES_JOURS = [1, 2, 3, 4, 5, 6, 7].map((jour) => ({ jour, ouverture: '00:00', fermeture: '23:59' }));
const demain = new Date(Date.now() + 86_400_000);
const jourDemain = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(demain);

// geo.api.gouv.fr simulé : la latitude décide de la commune.
const appels = [];
async function trouverCommune(lat, lon) {
  appels.push([lat, lon]);
  if (lat > 47.9 && lat < 48) return { code_insee: '99876', nom: 'Bourg Est' };
  if (lat > 47.75 && lat < 47.85) return { code_insee: '99875', nom: 'Bourg Ouest' };
  if (lat > 47.45 && lat < 47.55) return { code_insee: '99877', nom: 'Bourg Endormi' };
  if (lat > 45.95 && lat < 46.05) return { code_insee: '99878', nom: 'Bourg Lointain' };
  if (lat > 43.95 && lat < 44.05) throw new Error('HTTP 503');
  return null;
}

// Annuaire simulé (décision 0077) : seule la mairie de Bourg Lointain a une adresse.
const annuaireAppels = [];
const sourcesFiche = {
  ...sourcesHorsLigne,
  annuaire: async (c) => {
    annuaireAppels.push(c.code_insee);
    if (c.code_insee === '99878') return { champs: { email: 'mairie@bourg-lointain.invalid' } };
    throw new Error('hors ligne');
  },
};

let pool; let serveur; let port;

async function enProprietaire(fn) {
  const c = new pg.Client({ connectionString: urlProprietaire });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}
async function nettoyer(c) {
  await c.query('DELETE FROM marche WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM service_territoire WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM dechetterie WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM sortie_agenda WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T, T2]]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000875', 'CC Autour', true), ($2, '999000876', 'CC Lointaine', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
                     ($1, $5, '99875', 'Bourg Ouest', 'bourg-ouest', true, 'active', 47.80, 1.70),
                     ($2, $5, '99876', 'Bourg Est', 'bourg-est', true, 'active', 47.95, 1.95),
                     ($3, $5, '99877', 'Bourg Endormi', 'bourg-endormi', true, 'importee', 47.50, 1.80),
                     ($4, $6, '99878', 'Bourg Lointain', 'bourg-lointain', true, 'active', 46.00, 1.00)
                   ON CONFLICT (id) DO NOTHING`, [A, B, N, Z, T, T2]);
    await c.query(`INSERT INTO commune_preference (territoire_id, commune_id, rayon_evenements_km) VALUES ($1, $2, 15)
                   ON CONFLICT (commune_id) DO UPDATE SET rayon_evenements_km = 15`, [T, A]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/bourg-ouest/', $2, $3, 'provisoire'), ($1, '/bourg-est/', $2, $4, 'provisoire'), ($1, '/bourg-lointain/', $5, $6, 'provisoire')`,
    [HOTE, T, A, B, T2, Z]);
    // Un marché chaque jour dans chacune des deux communes servies.
    await c.query(`INSERT INTO marche (territoire_id, commune_id, nom, lieu, jours, heure_debut, heure_fin) VALUES
                     ($1, $2, 'Marché de l’Ouest', 'Place de l’Ouest', '{1,2,3,4,5,6,7}', '00:00', '23:59'),
                     ($1, $3, 'Marché de l’Est', 'Place de l’Est', '{1,2,3,4,5,6,7}', '00:00', '23:59')`, [T, A, B]);
    // Un service à trois lieux : près de A, près de B, itinérant.
    const { rows: [s] } = await c.query(`INSERT INTO service_territoire (territoire_id, nom, categorie, description, statut)
                                          VALUES ($1, 'Relais emploi', 'emploi_demarches', '', 'publiee') RETURNING id`, [T]);
    await c.query(`INSERT INTO service_lieu (service_id, territoire_id, libelle, itinerant, latitude, longitude, ordre) VALUES
                     ($1, $2, 'Antenne de l’Ouest', false, 47.801, 1.701, 1),
                     ($1, $2, 'Antenne de l’Est', false, 47.951, 1.951, 2),
                     ($1, $2, 'Bus de l’emploi', true, NULL, NULL, 3)`, [s.id, T]);
    await c.query(`INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver) VALUES
                     ($1, 'Déchetterie de l’Ouest', 'Route de l’Ouest', 47.79, 1.69, $2, $2, '04-01', '10-01'),
                     ($1, 'Déchetterie de l’Est', 'Route de l’Est', 47.96, 1.96, $2, $2, '04-01', '10-01')`, [T, JSON.stringify(TOUS_LES_JOURS)]);
    // Un événement OpenAgenda à Bourg Est, demain : hors du rayon de la mairie de A.
    const { rows: [g] } = await c.query(`INSERT INTO sortie_agenda (territoire_id, agenda, nom, lu_le) VALUES ($1, '875', 'Agenda de l’Est', now()) RETURNING id`, [T]);
    await c.query(`INSERT INTO sortie (territoire_id, agenda_id, uid, titre, cle, debut, lieu, ville, latitude, longitude, lien) VALUES
                     ($1, $2, 'e1', 'Concert de l’Est', $3, $4, 'Salle de l’Est', 'Bourg Est', 47.952, 1.952, 'https://openagenda.com/essai/e1')`,
    [T, g.id, `${jourDemain}|concert de l est`, demain.toISOString()]);
  });
  pool = creerPool(url);
  serveur = construireApp({ pool, hotePlateforme: '127.0.0.1', sourcesFiche, trouverCommune }).listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

function http(chemin, { methode = 'GET', corps = null } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { host: HOTE };
    if (corps !== null) headers['content-type'] = 'application/json';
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
const lire = (api) => http(`/bourg-ouest/api/${api}`);
const autour = (api, corps = ICI, commune = 'bourg-ouest') => http(`/${commune}/api/${api}/autour`, { methode: 'POST', corps });
const bandeau = (corps, commune = 'bourg-ouest') => http(`/${commune}/api/autour`, { methode: 'POST', corps });

test('position invalide : 400 sur chaque écran et sur le bandeau', opts, async () => {
  for (const api of ['marches', 'services', 'sorties', 'dechetteries']) {
    assert.equal((await autour(api, { latitude: 'ici' })).status, 400, api);
    assert.equal((await autour(api, {})).status, 400, api);
  }
  assert.equal((await bandeau({ latitude: 91, longitude: 0 })).status, 400);
});

test('marchés : distances depuis le point (la commune de l’adresse comprise), même rayon', opts, async () => {
  const m = await lire('marches');
  assert.equal(m.corps.autour, 'mairie');
  const ouest = m.corps.marches.find((x) => x.nom === 'Marché de l’Ouest');
  const est = m.corps.marches.find((x) => x.nom === 'Marché de l’Est');
  assert.equal(ouest.distance_km, 0, 'sans point : 0 pour la commune de l’adresse');
  assert.ok(est.distance_km > 15, 'sans point : l’Est est hors du rayon de la mairie');
  const r = await autour('marches');
  assert.equal(r.status, 200);
  assert.equal(r.corps.autour, 'moi');
  assert.equal(r.corps.rayon_km, 15, 'le rayon reste celui de la mairie');
  const ouestMoi = r.corps.marches.find((x) => x.nom === 'Marché de l’Ouest');
  const estMoi = r.corps.marches.find((x) => x.nom === 'Marché de l’Est');
  assert.ok(estMoi.distance_km < 2, `l’Est est près du point (${estMoi.distance_km})`);
  assert.ok(ouestMoi.distance_km > 15, 'la commune de l’adresse est mesurée, pas mise à 0');
  assert.equal(ouestMoi.ici, true);
  assert.ok(estMoi.passages.some((p) => p.groupe === 'aujourdhui'));
});

test('services : chaque lieu mesuré depuis le point ; l’itinérant reste sans distance', opts, async () => {
  const s = (await lire('services')).corps.services.find((x) => x.nom === 'Relais emploi');
  assert.ok(s.lieux[0].distance_km < 1 && s.lieux[1].distance_km > 15, 'sans point : depuis la mairie');
  const r = await autour('services');
  assert.equal(r.corps.autour, 'moi');
  const m = r.corps.services.find((x) => x.nom === 'Relais emploi');
  assert.deepEqual(m.lieux.map((l) => l.libelle), ['Antenne de l’Ouest', 'Antenne de l’Est', 'Bus de l’emploi'], 'ordre de la fiche gardé (le navigateur trie)');
  assert.ok(m.lieux[1].distance_km < 2 && m.lieux[0].distance_km > 15);
  assert.equal(m.lieux[2].distance_km, null);
});

test('événements : le rayon de la mairie, mesuré depuis le point ; un événement lointain de la mairie apparaît', opts, async () => {
  const m = await lire('sorties');
  assert.equal(m.corps.autour, 'mairie');
  assert.ok(!m.corps.evenements.some((e) => e.titre === 'Concert de l’Est'), 'hors du rayon de la mairie');
  const r = await autour('sorties');
  assert.equal(r.corps.autour, 'moi');
  assert.equal(r.corps.rayon_km, 15);
  const e = r.corps.evenements.find((x) => x.titre === 'Concert de l’Est');
  assert.ok(e && e.distance_km < 2, 'dans le rayon du point');
});

test('déchetteries : de la plus proche du point à la plus loin', opts, async () => {
  const m = await lire('dechetteries');
  assert.equal(m.corps.autour, 'mairie');
  assert.deepEqual(m.corps.dechetteries.map((d) => d.nom), ['Déchetterie de l’Ouest', 'Déchetterie de l’Est']);
  const r = await autour('dechetteries');
  assert.equal(r.corps.autour, 'moi');
  assert.deepEqual(r.corps.dechetteries.map((d) => d.nom), ['Déchetterie de l’Est', 'Déchetterie de l’Ouest']);
  assert.ok(r.corps.dechetteries[0].distance_km < 3);
});

test('bandeau : dans la commune de l’adresse, rien ; la position part arrondie', opts, async () => {
  appels.length = 0;
  const r = await bandeau({ latitude: 47.8012, longitude: 1.7034 });
  assert.equal(r.status, 200);
  assert.deepEqual(r.corps, { meme_commune: true });
  assert.deepEqual(appels, [[47.8, 1.7]], 'geo.api.gouv.fr reçoit la position arrondie à deux décimales');
});

test('bandeau : autre commune servie du territoire ⇒ son nom, son lien et ce qui est autour', opts, async () => {
  const r = await bandeau(ICI);
  assert.equal(r.status, 200);
  assert.equal(r.corps.meme_commune, false);
  assert.deepEqual(r.corps.commune, { nom: 'Bourg Est', territoire: true, servie: true, lien: { hote: HOTE, chemin: '/bourg-est/' } });
  assert.equal(r.corps.marches.autour, 'moi');
  assert.ok(r.corps.marches.marches.find((x) => x.nom === 'Marché de l’Est').distance_km < 2);
  assert.equal(r.corps.dechetteries.dechetteries[0].nom, 'Déchetterie de l’Est');
  assert.equal(r.corps.carburants.autour, 'moi');
  assert.equal(r.corps.transports.autour, 'moi');
  assert.ok(Array.isArray(r.corps.transports.arrets));
});

test('bandeau : commune non servie, hors territoire, hors de toute commune, panne', opts, async () => {
  const endormi = await bandeau({ latitude: 47.5, longitude: 1.8 });
  assert.deepEqual(endormi.corps.commune, { nom: 'Bourg Endormi', territoire: true, servie: false, lien: null });
  const loin = await bandeau({ latitude: 46.0, longitude: 1.0 });
  assert.deepEqual(loin.corps.commune, {
    nom: 'Bourg Lointain', territoire: false, servie: false, lien: null,
    invitation: { courriel: 'mairie@bourg-lointain.invalid', page: 'https://mairie-mezieres.github.io/mat-communes/proposer.html', depuis: 'Bourg Ouest' },
  }, 'une commune d’un autre territoire : nommée par la source, sans lien, avec l’invitation à écrire à sa mairie');
  assert.equal(endormi.corps.commune.invitation, undefined, 'une commune du territoire n’a pas d’invitation');
  assert.deepEqual((await bandeau({ latitude: 30, longitude: -30 })).corps, { commune: null });
  const panne = await bandeau({ latitude: 44.0, longitude: 1.0 });
  assert.equal(panne.status, 503);
});

test('invitation hors territoire : l’Annuaire lu une fois par commune ; sans adresse, pas de courriel', opts, async () => {
  annuaireAppels.length = 0;
  await bandeau({ latitude: 46.0, longitude: 1.0 });
  assert.deepEqual(annuaireAppels, [], 'adresse déjà en mémoire : l’Annuaire n’est pas relu');
  const { creerInvitation } = await import('../../lib/invitation.js');
  const inviter = creerInvitation({ sourcesFiche: sourcesHorsLigne, page: 'http://pas-en-https.invalid' });
  assert.deepEqual(await inviter('99999', 'Bourg Ouest'), { courriel: null, page: null, depuis: 'Bourg Ouest' }, 'panne ⇒ pas de courriel ; page hors https ⇒ pas de lien');
  const lent = creerInvitation({ sourcesFiche: { annuaire: () => new Promise(() => {}) } });
  const t0 = Date.now();
  assert.equal((await lent('99999')).courriel, null);
  assert.ok(Date.now() - t0 < 7_000, 'un Annuaire muet ne retient pas le bandeau');
});

test('la position n’est enregistrée nulle part (ni brute, ni arrondie)', opts, async () => {
  for (const api of ['marches', 'services', 'sorties', 'dechetteries']) await autour(api);
  await bandeau(ICI);
  const fuites = await enProprietaire(async (c) => {
    const { rows: tables } = await c.query(`SELECT quote_ident(n.nspname) || '.' || quote_ident(t.relname) AS t FROM pg_class t JOIN pg_namespace n ON n.oid = t.relnamespace
                                             WHERE t.relkind = 'r' AND n.nspname IN ('public', 'app', 'migration')`);
    const trouvees = [];
    for (const { t } of tables) {
      // Pas après « chiffre: » : un horodatage « …17:47:94… » n’existe pas, mais « "lat":47.94 » serait une position.
      const { rows } = await c.query(`SELECT count(*)::int AS n FROM ${t} x WHERE row_to_json(x)::text ~ '(^|[^0-9]:|[^:0-9])47\\.94'`);
      if (rows[0].n) trouvees.push(t);
    }
    return trouvees;
  });
  assert.deepEqual(fuites, []);
});
