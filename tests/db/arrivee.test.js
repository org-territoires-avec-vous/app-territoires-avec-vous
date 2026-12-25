// Formulaire d’arrivée (T20, BF-61, BF-62) : étapes enregistrées et reprises,
// étape obligatoire refusée tant que sa condition manque, « active » seulement
// étapes obligatoires faites, calendrier type, kit de lancement ; A ne voit ni
// ne modifie le parcours de B.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(8601); const A = uid(8611); const B = uid(8612);
const UA = uid(8641); const UA2 = uid(8642); const UB = uid(8643); const UT = uid(8644);
const ADMINS = {
  a: { utilisateur_id: UA, role: 'admin_commune', territoire_id: T, commune_id: A },
  b: { utilisateur_id: UB, role: 'admin_commune', territoire_id: T, commune_id: B },
  t: { utilisateur_id: UT, role: 'admin_territoire', territoire_id: T, commune_id: null },
};
let pool; let serveur; let base;

async function nettoyer(c) {
  for (const t of ['notification_destinataire', 'arrivee_etape', 'commune_arrivee', 'faq_entree', 'signalement_categorie', 'commune_fiche', 'commune_identite', 'role_attribution']) {
    await c.query(`DELETE FROM ${t} WHERE territoire_id = $1`, [T]);
  }
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
  await c.query(`UPDATE commune SET statut = 'en_arrivee' WHERE territoire_id = $1`, [T]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000861', 'Territoire arrivée', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $3, '98611', 'Arrivée A', 'arrivee-a', true, 'en_arrivee'), ($2, $3, '98612', 'Arrivée B', 'arrivee-b', true, 'en_arrivee')
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'arr-a-8641@essai.invalid', 'A1'), ($2, 'arr-a2-8642@essai.invalid', 'A2'),
                     ($3, 'arr-b-8643@essai.invalid', 'B'), ($4, 'arr-t-8644@essai.invalid', 'T') ON CONFLICT (id) DO NOTHING`, [UA, UA2, UB, UT]);
    await nettoyer(c);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    sourcesFiche: sourcesHorsLigne, sourcesEnvironnement: sourcesEnvHorsLigne, envoyerMail: async () => {},
  }).listen(0);
  base = `http://127.0.0.1:${serveur.address().port}`;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

async function appel(qui, chemin, methode = 'GET', corps) {
  const r = await fetch(`${base}/${chemin}`, {
    method: methode, headers: { 'x-essai': qui, 'content-type': 'application/json' }, ...(corps && { body: JSON.stringify(corps) }),
  });
  return { statut: r.status, corps: await r.json() };
}
const valider = (qui, etape) => appel(qui, 'api/admin/arrivee/valider', 'POST', { etape });

test('parcours : refus tant qu’il manque, reprise, puis « active »', opts, async () => {
  const debut = new Date();
  let e = (await appel('a', 'api/admin/arrivee')).corps;
  assert.equal(e.statut, 'en_arrivee');
  assert.equal(e.prochaine, 'identite');
  assert.deepEqual(e.obligatoires_restantes, ['identite', 'adresse', 'admins', 'fiche', 'signalements']);
  assert.equal(e.peut_terminer, false);
  assert.equal((await appel('a', 'api/admin/arrivee/terminer', 'POST')).statut, 409);
  assert.deepEqual(await valider('a', 'admins'), { statut: 409, corps: { erreur: '0 administrateur(s) sur 2' } });
  assert.equal((await valider('a', 'inconnue')).statut, 400);

  // Ce que les autres écrans de la console enregistrent, posé ici directement.
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO commune_identite (commune_id, territoire_id, nom_app, nom_court, palette) VALUES ($1, $2, 'Arrivée A Avec Toi', 'Arrivée A', 'bleu')`, [A, T]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES ('arrivee.essai.invalid', '/arrivee-a/', $1, $2, 'provisoire')`, [T, A]);
    await c.query(`INSERT INTO role_attribution (utilisateur_id, role, territoire_id, commune_id) VALUES ($1, 'admin_commune', $3, $4), ($2, 'admin_commune', $3, $4)`, [UA, UA2, T, A]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, telephone, provenance) VALUES ($1, $2, '01 02 03 04 05', '{"telephone":{"etat":"a_verifier"}}')`, [A, T]);
    await c.query(`INSERT INTO signalement_categorie (territoire_id, commune_id, libelle, ordre, destinataires) VALUES ($1, $2, 'Voirie', 1, '{}')`, [T, A]);
  });
  for (const etape of ['identite', 'adresse', 'admins']) assert.equal((await valider('a', etape)).statut, 200, etape);
  assert.deepEqual(await valider('a', 'fiche'), { statut: 409, corps: { erreur: 'des champs de la fiche restent « à vérifier »' } });
  assert.deepEqual(await valider('a', 'signalements'), { statut: 409, corps: { erreur: 'aucun e-mail ne part pour : Voirie (ajoutez un destinataire, ou l’e-mail de la mairie dans sa fiche)' } });

  // Reprise : ce qui est fait reste fait, la prochaine étape est la première à faire.
  e = (await appel('a', 'api/admin/arrivee')).corps;
  assert.deepEqual(e.etapes.filter((x) => x.faite_le).map((x) => x.code), ['identite', 'adresse', 'admins']);
  assert.equal(e.prochaine, 'fiche');
  assert.equal(e.etapes.find((x) => x.code === 'fiche').manque, 'des champs de la fiche restent « à vérifier »');

  assert.equal((await appel('a', 'api/admin/fiche/valider', 'POST', { champs: ['telephone'] })).statut, 200);
  // La mairie reçoit à défaut : son adresse suffit, sauf si elle a choisi « aucun e-mail ».
  await enSuperAdmin(url, (c) => c.query(`UPDATE commune_fiche SET email = 'mairie@arrivee.essai.invalid' WHERE commune_id = $1`, [A]));
  const rythme = (signalements) => appel('a', 'api/admin/notifications', 'PUT', { mairie: { signalements, idees: 'quotidien' }, destinataires: [] });
  assert.equal((await rythme('aucun')).statut, 200);
  assert.equal((await valider('a', 'signalements')).statut, 409);
  assert.equal((await rythme('quotidien')).statut, 200);
  for (const etape of ['fiche', 'signalements']) assert.equal((await valider('a', etape)).statut, 200, etape);

  // FAQ de l’arrivée : remplacée en bloc, 10 au plus ; une étape facultative se valide sur déclaration.
  const faq = [{ question: 'Où se trouve la bibliothèque ?', reponse: 'Derrière la mairie.' }, { question: 'Quand passe le marché ?', reponse: 'Le jeudi matin.' }];
  assert.equal((await appel('a', 'api/admin/arrivee/faq', 'PUT', { entrees: Array(11).fill(faq[0]) })).statut, 400);
  assert.deepEqual((await appel('a', 'api/admin/arrivee/faq', 'PUT', { entrees: faq })).corps, { nombre: 2 });
  assert.deepEqual((await appel('a', 'api/admin/arrivee/faq')).corps.entrees.map((x) => x.question).sort(), faq.map((x) => x.question).sort());
  assert.equal((await valider('a', 'faq')).statut, 200);
  e = (await appel('a', 'api/admin/arrivee')).corps;
  assert.deepEqual(e.etapes.find((x) => x.code === 'faq').nombre, 2);
  assert.deepEqual(e.obligatoires_restantes, []);
  assert.equal(e.peut_terminer, true);

  // Une condition qui ne tient plus bloque la fin, même étape validée.
  await enSuperAdmin(url, (c) => c.query('DELETE FROM role_attribution WHERE utilisateur_id = $1 AND commune_id = $2', [UA2, A]));
  assert.deepEqual((await appel('a', 'api/admin/arrivee/terminer', 'POST')).corps, { erreur: 'étapes obligatoires à faire', etapes: ['admins'] });
  await enSuperAdmin(url, (c) => c.query(`INSERT INTO role_attribution (utilisateur_id, role, territoire_id, commune_id) VALUES ($1, 'admin_commune', $2, $3)`, [UA2, T, A]));

  assert.deepEqual(await appel('a', 'api/admin/arrivee/terminer', 'POST'), { statut: 200, corps: { statut: 'active' } });
  assert.equal((await appel('a', 'api/admin/arrivee/terminer', 'POST')).statut, 409, 'une seule fois');
  const { statuts, journal } = await enSuperAdmin(url, async (c) => ({
    statuts: (await c.query('SELECT id, statut FROM commune WHERE territoire_id = $1 ORDER BY id', [T])).rows.map((r) => r.statut),
    journal: (await c.query(`SELECT action FROM journal_admin WHERE commune_id = $1 AND action LIKE 'arrivee.%' AND le >= $2 ORDER BY le`, [A, debut])).rows.map((r) => r.action),
  }));
  assert.deepEqual(statuts, ['active', 'en_arrivee'], 'A active, B toujours en arrivée');
  assert.ok(journal.includes('arrivee.terminer') && journal.filter((x) => x === 'arrivee.valider').length === 6);

  // L’admin du territoire suit le parcours.
  const suivi = (await appel('t', `api/admin/territoire/communes/${A}/arrivee`)).corps;
  assert.equal(suivi.statut, 'active');
});

test('cloisonnement : B ne voit ni ne modifie le parcours de A', opts, async () => {
  await enSuperAdmin(url, (c) => c.query(`INSERT INTO arrivee_etape (commune_id, territoire_id, etape) VALUES ($1, $2, 'documents') ON CONFLICT DO NOTHING`, [A, T]));
  const e = (await appel('b', 'api/admin/arrivee')).corps;
  assert.ok(e.etapes.every((x) => x.faite_le === null), 'aucune étape de A chez B');
  assert.equal((await appel('b', 'api/admin/arrivee/faq')).corps.entrees.length, 0);
  // En base, dans le contexte de B : ni lecture, ni écriture, ni activation de A.
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    await c.query(`SELECT set_config('app.role', 'admin_commune', true), set_config('app.territoire_id', $1, true), set_config('app.commune_id', $2, true)`, [T, B]);
    assert.equal((await c.query('SELECT count(*)::int AS n FROM arrivee_etape WHERE commune_id = $1', [A])).rows[0].n, 0);
    await assert.rejects(c.query(`INSERT INTO arrivee_etape (commune_id, territoire_id, etape) VALUES ($1, $2, 'tuiles')`, [A, T]), /row-level security/);
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }
  assert.equal((await appel('b', 'api/admin/arrivee/terminer', 'POST')).statut, 409, 'B n’a pas fini son parcours');
});

test('calendrier type et kit de lancement', opts, async () => {
  assert.equal((await appel('a', 'api/admin/arrivee/lancement', 'PUT', { date: '2027-02-30' })).statut, 400);
  assert.equal((await appel('a', 'api/admin/arrivee/lancement', 'PUT', { date: '2027-03-01' })).statut, 200);
  const e = (await appel('a', 'api/admin/arrivee')).corps;
  assert.deepEqual(e.calendrier.map((j) => `${j.jalon} ${j.date}`), ['J-30 2027-01-30', 'J-15 2027-02-14', 'J-7 2027-02-22', 'J0 2027-03-01', 'J+30 2027-03-31']);
  const k = (await appel('a', 'api/admin/arrivee/kit')).corps;
  assert.equal(k.adresse, 'https://arrivee.essai.invalid/arrivee-a/');
  assert.match(k.qr_svg, /^<svg [^>]*role="img"/);
  assert.match(k.affiche_html, /Arrivée A Avec Toi/);
  assert.ok(k.affiche_html.includes(k.qr_svg));
  assert.match(k.article, /Depuis le lundi 1 mars 2027, la commune de Arrivée A/);
  assert.match(k.article, /https:\/\/arrivee\.essai\.invalid\/arrivee-a\//);
  // Sans adresse, pas de kit ; sans date, l’article n’en invente pas.
  assert.equal((await appel('b', 'api/admin/arrivee/kit')).statut, 409);
  await appel('a', 'api/admin/arrivee/lancement', 'PUT', { date: null });
  assert.doesNotMatch((await appel('a', 'api/admin/arrivee/kit')).corps.article, /Depuis le/);
});
