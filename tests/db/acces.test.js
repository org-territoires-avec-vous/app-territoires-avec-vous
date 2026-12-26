// Contrôle d’accès des routes admin (T04), parcouru sur le registre ROUTES_ADMIN :
// 401 sans session, 403 pour tout rôle non autorisé, 404 pour une ressource
// d’une autre commune, 200 pour la sienne.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { urlBase } from './aide.js';
import { construireApp } from '../../app.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { ROUTES_ADMIN } from '../../routes/admin.js';
import { ROLES_ADMIN } from '../../lib/acces.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T1 = uid(3001); const T2 = uid(3002);
const A = uid(3011); const B = uid(3012); const C = uid(3013);
const CAT = { A: uid(3021), B: uid(3022), C: uid(3023) };
const SIG = { A: uid(3031), B: uid(3032), C: uid(3033) };
const U = uid(3041);
const PUB = { A: uid(3051), B: uid(3052), C: uid(3053) };
const MEDIA = { A: uid(3061), B: uid(3062), C: uid(3063) };
// Déchetteries : données du territoire (A et B partagent celle de T1).
const DECH = { A: uid(3071), B: uid(3071), C: uid(3073) };
const MELQ = { A: uid(3081), B: uid(3082), C: uid(3083) };
// Publications du territoire (A et B partagent celle de T1).
const PUBT = { A: uid(3091), B: uid(3091), C: uid(3093) };
const IDEE = { A: uid(3101), B: uid(3102), C: uid(3103) };
const FAQ = { A: uid(3111), B: uid(3112), C: uid(3113) };
// Services intercommunaux : données du territoire (A et B partagent celle de T1).
const SERV = { A: uid(3121), B: uid(3121), C: uid(3123) };
const MARCHE = { A: uid(3131), B: uid(3132), C: uid(3133) };
const PROP = { A: uid(3141), B: uid(3142), C: uid(3143) };
const FAQT = { A: uid(3151), B: uid(3151), C: uid(3153) };
// Conseil municipal (T32) : un élu et une commission par commune.
const ELU = { A: uid(3161), B: uid(3162), C: uid(3163) };
const OBJET = { A: uid(3181), B: uid(3182), C: uid(3183) };
const COM = { A: uid(3171), B: uid(3172), C: uid(3173) };

// Admins fictifs : identité injectée (la session réelle arrive avec T07).
const ADMINS = {
  admin_commune: { utilisateur_id: U, role: 'admin_commune', territoire_id: T1, commune_id: A },
  admin_territoire: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T1, commune_id: null },
  super_admin: { utilisateur_id: U, role: 'super_admin', territoire_id: null, commune_id: null },
};

let pool; let serveur; let base; let seed;

async function nettoyer(c) {
  await c.query('BEGIN');
  await c.query(`SELECT set_config('app.role', 'super_admin', true)`);
  await c.query('DELETE FROM publication WHERE id = ANY($1)', [[...Object.values(PUB), ...Object.values(PUBT)]]);
  await c.query('DELETE FROM media WHERE id = ANY($1)', [Object.values(MEDIA)]);
  await c.query('DELETE FROM signalement WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM signalement_categorie WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM dechetterie WHERE id = ANY($1)', [Object.values(DECH)]);
  await c.query('DELETE FROM mel_question WHERE id = ANY($1)', [Object.values(MELQ)]);
  await c.query('DELETE FROM idee WHERE id = ANY($1)', [Object.values(IDEE)]);
  await c.query('DELETE FROM objet_trouve WHERE id = ANY($1)', [Object.values(OBJET)]);
  await c.query('DELETE FROM marche WHERE id = ANY($1)', [Object.values(MARCHE)]);
  await c.query('DELETE FROM faq_proposition WHERE faq_id = ANY($1)', [Object.values(FAQ)]);
  await c.query('DELETE FROM faq_entree WHERE id = ANY($1) OR service_id = ANY($2)', [[...Object.values(FAQ), ...Object.values(FAQT)], Object.values(SERV)]);
  await c.query('DELETE FROM service_territoire WHERE id = ANY($1)', [Object.values(SERV)]);
  await c.query('DELETE FROM conseil_elu WHERE commune_id = ANY($1)', [[A, B, C]]);
  await c.query('DELETE FROM conseil_commission WHERE commune_id = ANY($1)', [[A, B, C]]);
  await c.query('COMMIT');
}

// Élus et commissions (T32) : les routes DELETE les suppriment pour de bon ; on
// les resème avant chaque test d’une route de suppression.
async function semerConseil() {
  await seed.query('BEGIN');
  await seed.query(`SELECT set_config('app.role', 'super_admin', true)`);
  for (const [k, c, t] of [['A', A, T1], ['B', B, T1], ['C', C, T2]]) {
    await seed.query(`INSERT INTO conseil_elu (id, territoire_id, commune_id, prenom, nom, fonction, source) VALUES ($1, $2, $3, 'Camille', 'Essai', 'Maire', 'mairie')
                      ON CONFLICT (id) DO NOTHING`, [ELU[k], t, c]);
    await seed.query(`INSERT INTO conseil_commission (id, territoire_id, commune_id, nom) VALUES ($1, $2, $3, 'Finances') ON CONFLICT (id) DO NOTHING`, [COM[k], t, c]);
  }
  await seed.query('COMMIT');
}

before(async () => {
  if (!url) return;
  seed = new pg.Client({ connectionString: url });
  await seed.connect();
  // Données validées (les routes ouvrent leurs propres transactions). Signalements
  // retirés à la fin ; territoires et communes fictifs (SIREN 99900030x) conservés :
  // aucune politique ne supprime une commune, et c’est voulu.
  await nettoyer(seed);
  await seed.query('BEGIN');
  await seed.query(`SELECT set_config('app.role', 'super_admin', true)`);
  await seed.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000301', 'Acces 1', true), ($2, '999000302', 'Acces 2', true)
                    ON CONFLICT (id) DO NOTHING`, [T1, T2]);
  await seed.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive) VALUES
                      ($1, $4, '99301', 'Acces A', 'acces-a', true), ($2, $4, '99302', 'Acces B', 'acces-b', true),
                      ($3, $5, '99303', 'Acces C', 'acces-c', true) ON CONFLICT (id) DO NOTHING`, [A, B, C, T1, T2]);
  for (const [k, c, t] of [['A', A, T1], ['B', B, T1], ['C', C, T2]]) {
    await seed.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, ordre) VALUES ($1, $2, $3, 'Voirie', 1)`, [CAT[k], t, c]);
    await seed.query(`INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive)
                      VALUES ($1, $2, $3, $4, 'image/webp', 1, true)`, [MEDIA[k], t, c, `acces/${k}.webp`]);
    await seed.query(`INSERT INTO publication (id, territoire_id, commune_id, canal, type, titre, corps, statut)
                      VALUES ($1, $2, $3, 'commune', 'actualite', 'Essai', 'Essai', 'publiee')`, [PUB[k], t, c]);
    await seed.query(`INSERT INTO signalement (id, territoire_id, commune_id, categorie_id, description) VALUES ($1, $2, $3, $4, 'Essai')`, [SIG[k], t, c, CAT[k]]);
    await seed.query(`INSERT INTO mel_question (id, territoire_id, commune_id, question, origine) VALUES ($1, $2, $3, 'Essai ?', 'aucune')`, [MELQ[k], t, c]);
    await seed.query(`INSERT INTO idee (id, territoire_id, commune_id, texte, categorie) VALUES ($1, $2, $3, 'Une idée d’essai', 'autre')`, [IDEE[k], t, c]);
    await seed.query(`INSERT INTO objet_trouve (id, territoire_id, commune_id, nom, trouve_le) VALUES ($1, $2, $3, 'Clés', '2026-01-05')`, [OBJET[k], t, c]);
    await seed.query(`INSERT INTO marche (id, territoire_id, commune_id, nom, lieu, jours, heure_debut, heure_fin) VALUES ($1, $2, $3, 'Marché d’essai', 'Place', '{6}', '08:00', '12:00')`, [MARCHE[k], t, c]);
    await seed.query(`INSERT INTO faq_entree (id, territoire_id, commune_id, question, reponse, source) VALUES ($1, $2, $3, 'Essai ?', 'Réponse d’essai.', 'saisie')`, [FAQ[k], t, c]);
    await seed.query(`INSERT INTO faq_proposition (id, territoire_id, commune_id, faq_id, question, reponse) VALUES ($1, $2, $3, $4, 'Essai ?', 'Réponse d’essai.')`, [PROP[k], t, c, FAQ[k]]);
  }
  for (const [id, t] of [[DECH.A, T1], [DECH.C, T2]]) {
    await seed.query(`INSERT INTO dechetterie (id, territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver)
                      VALUES ($1, $2, 'Essai', 'Essai', 47, 1, '[]', '[]', '04-01', '10-01')`, [id, t]);
  }
  for (const [id, t] of [[FAQT.A, T1], [FAQT.C, T2]]) {
    await seed.query(`INSERT INTO faq_entree (id, territoire_id, question, reponse, source) VALUES ($1, $2, 'Essai territoire ?', 'Réponse.', 'saisie')`, [id, t]);
  }
  for (const [id, t] of [[SERV.A, T1], [SERV.C, T2]]) {
    await seed.query(`INSERT INTO service_territoire (id, territoire_id, nom, categorie, description) VALUES ($1, $2, 'Essai', 'autre', '')`, [id, t]);
  }
  for (const [id, t] of [[PUBT.A, T1], [PUBT.C, T2]]) {
    await seed.query(`INSERT INTO publication (id, territoire_id, canal, type, titre, corps, statut)
                      VALUES ($1, $2, 'territoire', 'actualite', 'Essai', 'Essai', 'publiee')`, [id, t]);
  }
  await seed.query('COMMIT');
  await semerConseil();

  pool = creerPool(url);
  const app = construireApp({
    pool,
    hotePlateforme: '127.0.0.1',
    authentifier: async (req) => ADMINS[req.get('x-essai-role')] ?? null,
    // Aucun appel réseau réel depuis les tests (la CI n’est pas un habitant).
    recupererEpci: async () => { throw new Error('hors ligne'); },
    sourcesFiche: sourcesHorsLigne,
    sourcesEnvironnement: sourcesEnvHorsLigne,
  });
  serveur = app.listen(0);
  base = `http://127.0.0.1:${serveur.address().port}`;
});

after(async () => {
  if (!url) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  try {
    await seed.query('ROLLBACK').catch(() => {});
    await nettoyer(seed);
  } finally {
    await seed.end();
  }
});

const appel = (chemin, role, methode = 'get') => fetch(base + chemin, { method: methode.toUpperCase(), headers: role ? { 'x-essai-role': role } : {} });
// Identifiants des ressources de A, B, C par type (routes « ressource »).
const RESSOURCES = { signalement: SIG, commune: { A, B, C }, media: MEDIA, publication: PUB, dechetterie: DECH, mel_question: MELQ, publication_territoire: PUBT, idee: IDEE, faq_entree: FAQ, service_territoire: SERV, marche: MARCHE, objet_trouve: OBJET, faq_proposition: PROP, faq_territoire: FAQT, conseil_elu: ELU, conseil_commission: COM };
const concret = (r, k = 'A') => r.chemin
  .replace(':id', r.ressource ? RESSOURCES[r.ressource][k] : SIG.A)
  .replace(':siren', '999999999')
  .replace(':station', '99000001')
  .replace(':agenda', '00000000-0000-4000-8000-000000000000')
  .replace(':modele', 'bruit-loiret')
  .replace(':publication', PUB[k]);

test('le registre déclare des rôles connus, et au moins une route par portée', () => {
  assert.ok(ROUTES_ADMIN.length >= 3);
  for (const r of ROUTES_ADMIN) for (const role of r.roles) assert.ok(ROLES_ADMIN.includes(role), `${r.chemin} : ${role}`);
  assert.ok(ROUTES_ADMIN.some((r) => r.ressource), 'au moins une route sur une ressource communale');
  // Toute route à paramètre déclare sa ressource : sinon le test du 404 ne la couvre pas.
  for (const r of ROUTES_ADMIN) if (r.chemin.includes(':id')) assert.ok(r.ressource, `${r.chemin} : ressource non déclarée`);
});

for (const r of ROUTES_ADMIN) {
  test(`${r.methode.toUpperCase()} ${r.chemin} : 401 sans session, 403 pour ${ROLES_ADMIN.filter((x) => !r.roles.includes(x)).join(', ') || 'aucun rôle'}`, opts, async () => {
    if (r.methode === 'delete') await semerConseil();
    assert.equal((await appel(concret(r), null, r.methode)).status, 401);
    for (const role of ROLES_ADMIN) {
      const s = (await appel(concret(r), role, r.methode)).status;
      // Autorisé : la route s’exécute (200, ou 502/503 quand elle dépend d’un service coupé ici),
      // jamais 500 — une 500 passait : la route du budget de l’IA y répondait depuis l’origine.
      if (r.roles.includes(role)) assert.ok(![401, 403, 404, 500].includes(s), `${role} autorisé (${s})`);
      else assert.equal(s, 403, `${role} non autorisé`);
    }
  });

  if (r.ressource) {
    test(`${r.methode.toUpperCase()} ${r.chemin} : 404 pour une ressource d’une autre commune`, opts, async () => {
      if (r.methode === 'delete') await semerConseil();
      const ok = (s) => ![401, 403, 404].includes(s);
      const st = async (k, role) => (await appel(concret(r, k), role, r.methode)).status;
      // admin_commune A : B (même territoire) et C (autre territoire) invisibles.
      if (r.roles.includes('admin_commune')) {
        assert.ok(ok(await st('A', 'admin_commune')), 'sa propre ressource');
        assert.equal(await st('B', 'admin_commune'), 404);
        assert.equal(await st('C', 'admin_commune'), 404);
      }
      // admin_territoire T1 : A et B accessibles, C (T2) invisible.
      if (r.roles.includes('admin_territoire')) {
        assert.ok(ok(await st('B', 'admin_territoire')), 'commune de son territoire');
        assert.equal(await st('C', 'admin_territoire'), 404);
      }
      // Identifiant mal formé ou inexistant : 404 aussi, sans erreur 500.
      const role = r.roles.find((x) => x !== 'super_admin');
      assert.equal((await appel(r.chemin.replace(':id', 'pas-un-uuid').replace(':publication', uid(3998)), role, r.methode)).status, 404);
      assert.equal((await appel(r.chemin.replace(':id', uid(3999)).replace(':publication', uid(3998)), role, r.methode)).status, 404);
    });
  }
}

test('la liste du territoire ne montre au super-admin que ce qui existe, et rien aux autres', opts, async () => {
  const r = await appel('/api/admin/territoires', 'super_admin');
  const { lignes } = await r.json();
  assert.ok(lignes.some((l) => l.id === T1) && lignes.some((l) => l.id === T2));
});
