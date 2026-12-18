// Agenda du territoire (décision 0054) : les manifestations publiées de toutes
// les communes servies du territoire, et celles de l’intercommunalité qui
// ciblent la commune de l’adresse. Cloisonnement : rien d’un autre territoire,
// rien d’une commune non servie, rien de non publié, ni de passé, ni d’une
// actualité ; une publication du territoire ciblée ailleurs reste invisible.
// Distance entre mairies : calculée, jamais inventée (nulle sans coordonnées).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase, connecter, poserContexte } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T1 = uid(6901); const T2 = uid(6902);
const A = uid(6911); const B = uid(6912); const C = uid(6913); const D = uid(6914); const E = uid(6915);
const U = uid(6941);
const HOTE = 'agenda-territoire.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T1, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T1, commune_id: B },
};
let pool; let serveur; let port;

async function nettoyer(c) {
  await c.query('DELETE FROM publication WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM commune_preference WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T1, T2]]);
}

// Une manifestation (canal commune ou territoire), publiée sauf mention contraire.
async function evenement(c, { commune = null, territoire = T1, titre, dans = 3, type = 'evenement', statut = 'publiee', cibles = [] }) {
  const { rows: [p] } = await c.query(
    `INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, debut, fin, statut, publie_le)
     VALUES ($1, $2, $3, $4, $5, '', now() + make_interval(days => $6), now() + make_interval(days => $6, hours => 2), $7,
             CASE WHEN $7 = 'publiee' THEN now() END) RETURNING id`,
    [territoire, commune, commune ? 'commune' : 'territoire', type, titre, dans, statut],
  );
  for (const cible of cibles) {
    await c.query('INSERT INTO publication_cible (publication_id, territoire_id, commune_id) VALUES ($1, $2, $3)', [p.id, territoire, cible]);
  }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000691', 'Territoire agenda', true), ($2, '999000692', 'Autre territoire agenda', true)
                   ON CONFLICT (id) DO NOTHING`, [T1, T2]);
    // A et B à 0,1° de longitude (≈ 7,5 km à cette latitude) ; E sans coordonnées ; D non servie ; C ailleurs.
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
                     ($1, $6, '99691', 'Agenda A', 'agenda-a', true, 'active', 47.8, 1.8),
                     ($2, $6, '99692', 'Agenda B', 'agenda-b', true, 'en_arrivee', 47.8, 1.9),
                     ($3, $7, '99693', 'Agenda C', 'agenda-c', true, 'active', 47.8, 1.85),
                     ($4, $6, '99694', 'Agenda D', 'agenda-d', true, 'importee', 47.8, 1.81),
                     ($5, $6, '99695', 'Agenda E', 'agenda-e', true, 'active', NULL, NULL)
                   ON CONFLICT (id) DO NOTHING`, [A, B, C, D, E, T1, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'agenda-6941@essai.invalid', 'Admin agenda') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/agenda-a/', $2, $3, 'provisoire'), ($1, '/agenda-b/', $2, $4, 'provisoire'), ($1, '/agenda-c/', $5, $6, 'provisoire')`,
    [HOTE, T1, A, B, T2, C]);

    await evenement(c, { commune: A, titre: 'Loto de A', dans: 5 });
    await evenement(c, { commune: B, titre: 'Brocante de B', dans: 2 });
    await evenement(c, { commune: B, titre: 'Brouillon de B', statut: 'brouillon' });
    await evenement(c, { commune: B, titre: 'Passé de B', dans: -3 });
    await evenement(c, { commune: B, titre: 'Actualité de B', type: 'actualite' });
    await evenement(c, { commune: D, titre: 'De D non servie' });
    await evenement(c, { commune: E, titre: 'Concert de E', dans: 4 });
    await evenement(c, { territoire: T2, commune: C, titre: 'De C autre territoire' });
    await evenement(c, { titre: 'Forum du territoire', dans: 1 });
    await evenement(c, { titre: 'Pour B seulement', cibles: [B] });
    await evenement(c, { titre: 'Pour A et B', dans: 6, cibles: [A, B] });
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', clePush: 'cle-essai', sourcesFiche: sourcesHorsLigne, envoyerMail: async () => {},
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

function http(chemin, { hote = HOTE, methode = 'GET', corps = null, qui = null } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { host: hote };
    if (corps !== null) headers['content-type'] = 'application/json';
    if (qui) headers['x-essai'] = qui;
    const req = request({ host: '127.0.0.1', port, path: chemin, method: methode, headers }, (res) => {
      const m = [];
      res.on('data', (x) => m.push(x));
      res.on('end', () => { const t = Buffer.concat(m).toString('utf8'); resolve({ status: res.statusCode, corps: t.startsWith('{') ? JSON.parse(t) : t }); });
    });
    req.on('error', reject);
    req.end(corps === null ? undefined : JSON.stringify(corps));
  });
}
const habitant = (commune, chemin) => http(`/agenda-${commune}/${chemin}`);
const preferences = (qui, corps) => http('/api/admin/preferences', { hote: '127.0.0.1', methode: 'PUT', corps, qui });

test('A voit toutes les manifestations publiées et à venir du territoire, dans l’ordre des dates', opts, async () => {
  const r = await habitant('a', 'api/agenda/territoire');
  assert.equal(r.status, 200);
  assert.equal(r.corps.territoire, 'Territoire agenda');
  assert.equal(r.corps.rayon_km, 15, 'rayon par défaut (BF-31 ; 15 km depuis le 13 décembre 2026)');
  assert.deepEqual(r.corps.evenements.map((e) => [e.titre, e.canal, e.commune, e.ici]), [
    ['Forum du territoire', 'territoire', null, false],
    ['Brocante de B', 'commune', 'Agenda B', false],
    ['Concert de E', 'commune', 'Agenda E', false],
    ['Loto de A', 'commune', 'Agenda A', true],
    ['Pour A et B', 'territoire', null, false],
  ]);
});

test('distance entre mairies : calculée, 0 pour sa commune, nulle sans coordonnées (jamais inventée)', opts, async () => {
  const { evenements } = (await habitant('a', 'api/agenda/territoire')).corps;
  const d = Object.fromEntries(evenements.map((e) => [e.titre, e.distance_km]));
  assert.ok(Math.abs(d['Brocante de B'] - 7.5) <= 0.1, `A–B ≈ 7,5 km, lu ${d['Brocante de B']}`);
  assert.equal(d['Loto de A'], 0);
  assert.equal(d['Concert de E'], null);
  assert.equal(d['Forum du territoire'], null, 'une publication du territoire n’a pas de mairie');
});

test('cibles du territoire respectées ; B voit ce qui la cible, et A depuis B', opts, async () => {
  const titres = (await habitant('b', 'api/agenda/territoire')).corps.evenements.map((e) => e.titre);
  assert.ok(titres.includes('Pour B seulement'));
  assert.ok(titres.includes('Loto de A'));
  assert.ok(!(await habitant('a', 'api/agenda/territoire')).corps.evenements.some((e) => e.titre === 'Pour B seulement'));
});

test('autre territoire : C ne voit rien de T1, et T1 rien de C', opts, async () => {
  const r = await habitant('c', 'api/agenda/territoire');
  assert.deepEqual(r.corps.evenements.map((e) => e.titre), ['De C autre territoire']);
  assert.equal(r.corps.territoire, 'Autre territoire agenda');
});

test('la fonction ne sert que le contexte public d’une adresse', opts, async () => {
  const c = await connecter(url);
  try {
    for (const ctx of [
      { role: 'admin_commune', territoire: T1, commune: A, utilisateur: U },
      { role: 'public', territoire: T1 },
      { role: 'public', territoire: T2, commune: A },
    ]) {
      await c.query('BEGIN');
      await poserContexte(c, ctx);
      const { rows } = await c.query('SELECT titre FROM app.agenda_territoire()');
      await c.query('ROLLBACK');
      assert.deepEqual(rows, [], JSON.stringify(ctx));
    }
  } finally {
    await c.end();
  }
});

test('rayon : réglé par la mairie (1 à 100 km), sans effet sur une autre commune', opts, async () => {
  for (const mauvais of [0, 101, 2.5, '20', null]) {
    assert.equal((await preferences('A', { rayon_evenements_km: mauvais })).status, 400, `refusé : ${mauvais}`);
  }
  const r = await preferences('A', { rayon_evenements_km: 5 });
  assert.equal(r.status, 200);
  assert.equal(r.corps.rayon_evenements_km, 5);
  assert.equal(r.corps.bandeau_territoire, true, 'les autres réglages sont conservés');
  assert.equal((await habitant('a', 'api/agenda/territoire')).corps.rayon_km, 5);
  assert.equal((await habitant('b', 'api/agenda/territoire')).corps.rayon_km, 15);
  await assert.rejects(
    enSuperAdmin(url, (c) => c.query('UPDATE commune_preference SET rayon_evenements_km = 0 WHERE commune_id = $1', [A])),
    /commune_preference_rayon_check/, 'la base refuse aussi',
  );
});

test('l’agenda de la commune reste inchangé (ses manifestations seulement)', opts, async () => {
  const r = await habitant('a', 'api/agenda');
  assert.deepEqual(r.corps.evenements.map((e) => e.titre), ['Loto de A']);
});

// Photos d’une manifestation de l’intercommunalité (complément du 18 décembre
// 2026 à la décision 0041) : média sans commune, du même territoire. Avant la
// migration 0053, la jointure « m.commune_id = p.commune_id » (NULL = NULL)
// les écartait toutes ; une photo d’une commune ne s’y glisse pas pour autant.
test('photos d’une manifestation de l’intercommunalité : médias du territoire seulement', opts, async () => {
  const [M1, M2] = [uid(6951), uid(6952)];
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, texte_alt) VALUES
                     ($1, $3, NULL, 't/999000691/territoire/publication/a.webp', 'image/webp', 10, 'Forum'),
                     ($2, $3, $4, 't/999000691/c/99691/publication/b.webp', 'image/webp', 10, 'De A')
                   ON CONFLICT (id) DO NOTHING`, [M1, M2, T1, A]);
    await c.query(`UPDATE publication SET photos = $1 WHERE titre = 'Forum du territoire' AND territoire_id = $2`, [[M1, M2], T1]);
  });
  const client = await connecter(url);
  try {
    await client.query('BEGIN');
    await poserContexte(client, { role: 'public', territoire: T1, commune: A });
    const { rows } = await client.query(`SELECT photos FROM app.agenda_territoire() WHERE titre = 'Forum du territoire'`);
    assert.deepEqual(rows[0].photos, [{ cle: 't/999000691/territoire/publication/a.webp', alt: 'Forum' }]);
  } finally {
    await client.query('ROLLBACK');
    await client.end();
    await enSuperAdmin(url, async (c) => {
      await c.query('UPDATE publication SET photos = \'{}\' WHERE territoire_id = $1', [T1]);
      await c.query('DELETE FROM media WHERE id = ANY($1)', [[M1, M2]]);
    });
  }
});
