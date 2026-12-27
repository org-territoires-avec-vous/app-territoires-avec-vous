// Purges RGPD (décision 0082, migration 0060) : ce qui est échu disparaît, photo
// comprise ; ce qui ne l’est pas reste. Une durée annoncée aux habitants sans
// purge serait une information fausse.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { connecter, poserContexte, urlBase } from './aide.js';
import { uid } from './aide-seed.js';
import { creerPool } from '../../db/contexte.js';
import { purgerRgpd } from '../../lib/purge-rgpd.js';

const url = urlBase('DATABASE_URL');
const urlMigrateur = urlBase('DATABASE_MIGRATOR_URL');
const opts = { skip: url && urlMigrateur ? false : 'base absente' };
const T = uid(9561); const C = uid(9562); const CAT = uid(9563); const U = uid(9564);
const M_VIEUX = uid(9571); const M_RECENT = uid(9572); const M_CAPTURE = uid(9573);
const S_VIEUX = uid(9581); const S_RECENT = uid(9582); const S_OUVERT = uid(9583); const S_MOIS = uid(9584);
const I_VIEILLE = uid(9591); const I_RECENTE = uid(9592); const I_ETUDE = uid(9593);
const P_MORT = uid(9601); const P_RECENT = uid(9602); const P_VIVANT = uid(9603);
const A_VIEILLE = uid(9611); const A_RECENTE = uid(9612);
const ANS = "now() - interval '400 days'";
let pool;

async function enContexte(fn) {
  const c = await connecter(urlMigrateur);
  try {
    await c.query('BEGIN');
    await poserContexte(c, { role: 'super_admin', utilisateur: U });
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    await c.end();
  }
}

async function nettoyer(c) {
  await c.query('DELETE FROM signalement WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM idee WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM push_abonnement WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM anomalie WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM journal_admin WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM media WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM session WHERE utilisateur_id = $1', [U]);
  await c.query('DELETE FROM lien_connexion WHERE utilisateur_id = $1', [U]);
}

before(async () => {
  if (opts.skip) return;
  await enContexte(async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999009561', 'Territoire purges', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES ($1, $2, '97956', 'Purges', 'purges-rgpd', true, 'active') ON CONFLICT (id) DO NOTHING`, [C, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'purges-9564@exemple.test', 'Purges') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, ordre) VALUES ($1, $2, $3, 'Voirie', 1) ON CONFLICT (id) DO NOTHING`, [CAT, T, C]);
    await c.query(`INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive) VALUES
      ($1, $4, $5, 'purges/vieux.jpg', 'image/jpeg', 10, true), ($2, $4, $5, 'purges/recent.jpg', 'image/jpeg', 10, true),
      ($3, $4, $5, 'purges/capture.png', 'image/png', 10, true)`, [M_VIEUX, M_RECENT, M_CAPTURE, T, C]);
    await c.query(`INSERT INTO signalement (id, territoire_id, commune_id, categorie_id, description, photo_media, contact, statut, clos_le) VALUES
      ($1, $4, $5, $6, 'clos il y a plus d’un an', $7, 'contact@exemple.test', 'resolu', ${ANS}),
      ($2, $4, $5, $6, 'clos récemment', $8, null, 'rejete', now() - interval '20 days'),
      ($3, $4, $5, $6, 'jamais clos', null, null, 'en_cours', null),
      ($9, $4, $5, $6, 'clos il y a 40 jours', null, null, 'resolu', now() - interval '40 days')`, [S_VIEUX, S_RECENT, S_OUVERT, T, C, CAT, M_VIEUX, M_RECENT, S_MOIS]);
    await c.query(`UPDATE signalement SET cree_le = ${ANS} WHERE id = $1`, [S_OUVERT]);
    await c.query(`INSERT INTO idee (id, territoire_id, commune_id, texte, categorie, statut) VALUES
      ($1, $4, $5, 'idée tranchée il y a longtemps', 'voirie', 'retenue'),
      ($2, $4, $5, 'idée tranchée récemment', 'voirie', 'non_retenue'),
      ($3, $4, $5, 'idée à l’étude', 'voirie', 'etude')`, [I_VIEILLE, I_RECENTE, I_ETUDE, T, C]);
    await c.query(`UPDATE idee SET statut_le = ${ANS}, cree_le = ${ANS} WHERE id IN ($1, $2)`, [I_VIEILLE, I_ETUDE]);
    await c.query(`UPDATE idee SET statut_le = ${ANS} WHERE id = $1`, [I_ETUDE]);
    await c.query(`INSERT INTO push_abonnement (id, territoire_id, commune_id, endpoint, cle_p256dh, cle_auth, echec_le) VALUES
      ($1, $4, $5, 'https://push.exemple.test/mort', 'k', 'a', now() - interval '31 days'),
      ($2, $4, $5, 'https://push.exemple.test/recent', 'k', 'a', now() - interval '2 days'),
      ($3, $4, $5, 'https://push.exemple.test/vivant', 'k', 'a', null)`, [P_MORT, P_RECENT, P_VIVANT, T, C]);
    await c.query(`INSERT INTO anomalie (id, territoire_id, commune_id, auteur_id, type, page, description, capture_media, cree_le) VALUES
      ($1, $3, $4, $5, 'bug', '/x', 'vieille', $6, ${ANS}), ($2, $3, $4, $5, 'bug', '/x', 'récente', null, now())`, [A_VIEILLE, A_RECENTE, T, C, U, M_CAPTURE]);
    await c.query(`INSERT INTO journal_admin (territoire_id, commune_id, utilisateur_id, role, action, le) VALUES
      ($1, $2, $3, 'super_admin', 'purge.vieux', ${ANS}), ($1, $2, $3, 'super_admin', 'purge.recent', now())`, [T, C, U]);
    await c.query(`INSERT INTO session (jeton_hash, utilisateur_id, hote, expire_le) VALUES
      ('\\x01', $1, 'x.test', now() - interval '1 minute'), ('\\x02', $1, 'x.test', now() + interval '1 day')`, [U]);
    await c.query(`INSERT INTO lien_connexion (jeton_hash, utilisateur_id, hote, expire_le) VALUES
      ('\\x03', $1, 'x.test', now() - interval '1 minute'), ('\\x04', $1, 'x.test', now() + interval '10 minutes')`, [U]);
  });
  pool = creerPool(url);
});

after(async () => {
  if (opts.skip) return;
  await pool?.fermer();
  await enContexte(nettoyer);
});

test('purge : l’échu disparaît (photo et capture comprises), le reste demeure', opts, async () => {
  const effaces = [];
  const stockage = { supprimer: async (cle) => { effaces.push(cle); } };
  const r = await purgerRgpd(pool, { stockage });
  assert.ok(r.signalements >= 1 && r.idees >= 1 && r.abonnements >= 1 && r.journal >= 1 && r.anomalies >= 1 && r.sessions >= 1 && r.liens >= 1, JSON.stringify(r));
  assert.ok(effaces.includes('purges/vieux.jpg') && effaces.includes('purges/capture.png'));
  assert.ok(!effaces.includes('purges/recent.jpg'), 'la photo d’un signalement non échu reste');

  const reste = await enContexte(async (c) => ({
    signalements: (await c.query('SELECT id FROM signalement WHERE territoire_id = $1 ORDER BY id', [T])).rows.map((x) => x.id),
    idees: (await c.query('SELECT id FROM idee WHERE territoire_id = $1 ORDER BY id', [T])).rows.map((x) => x.id),
    abonnements: (await c.query('SELECT id FROM push_abonnement WHERE territoire_id = $1 ORDER BY id', [T])).rows.map((x) => x.id),
    anomalies: (await c.query('SELECT id FROM anomalie WHERE territoire_id = $1 ORDER BY id', [T])).rows.map((x) => x.id),
    journal: (await c.query('SELECT action FROM journal_admin WHERE territoire_id = $1', [T])).rows.map((x) => x.action),
    medias: (await c.query('SELECT id FROM media WHERE territoire_id = $1 ORDER BY id', [T])).rows.map((x) => x.id),
    sessions: (await c.query('SELECT jeton_hash FROM session WHERE utilisateur_id = $1', [U])).rowCount,
    liens: (await c.query('SELECT jeton_hash FROM lien_connexion WHERE utilisateur_id = $1', [U])).rowCount,
  }));
  assert.deepEqual(reste.signalements, [S_RECENT, S_OUVERT], 'un signalement jamais clos n’est pas effacé, même ancien ; un signalement clos depuis plus d’un mois l’est (migration 0072)');
  assert.deepEqual(reste.idees, [I_RECENTE, I_ETUDE], 'une idée à l’étude n’est pas effacée');
  assert.deepEqual(reste.abonnements, [P_RECENT, P_VIVANT]);
  assert.deepEqual(reste.anomalies, [A_RECENTE]);
  assert.deepEqual(reste.journal, ['purge.recent']);
  assert.deepEqual(reste.medias, [M_RECENT]);
  assert.equal(reste.sessions, 1);
  assert.equal(reste.liens, 1);

  const encore = await purgerRgpd(pool, { stockage });
  assert.equal(encore.signalements + encore.idees + encore.anomalies, 0, 'rejouer ne retire rien de plus');
});

test('idée : la date de réponse suit le statut', opts, async () => {
  const lu = () => enContexte(async (c) => (await c.query('SELECT statut_le FROM idee WHERE id = $1', [I_RECENTE])).rows[0].statut_le);
  await enContexte((c) => c.query(`UPDATE idee SET statut_le = ${ANS} WHERE id = $1`, [I_RECENTE]));
  await enContexte((c) => c.query(`UPDATE idee SET votes = votes + 1 WHERE id = $1`, [I_RECENTE]));
  assert.ok(Date.now() - (await lu()).getTime() > 300 * 86400_000, 'un vote ne change pas la date de réponse');
  await enContexte((c) => c.query(`UPDATE idee SET statut = 'retenue' WHERE id = $1`, [I_RECENTE]));
  assert.ok(Date.now() - (await lu()).getTime() < 60_000, 'un nouveau statut la remet à aujourd’hui');
});

test('un objet que le stockage refuse d’effacer est compté, pas une panne', opts, async () => {
  await enContexte(async (c) => {
    await c.query(`INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive) VALUES ($1, $2, $3, 'purges/refus.jpg', 'image/jpeg', 10, true)`, [uid(9621), T, C]);
    await c.query(`INSERT INTO signalement (territoire_id, commune_id, categorie_id, description, photo_media, statut, clos_le) VALUES ($1, $2, $3, 'clos', $4, 'resolu', ${ANS})`, [T, C, CAT, uid(9621)]);
  });
  const r = await purgerRgpd(pool, { stockage: { supprimer: async () => { throw new Error('refus'); } } });
  assert.equal(r.objets_restants, 1);
});
