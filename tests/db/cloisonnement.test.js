// Tests de cloisonnement (T02, BT-02) — écrits AVANT le schéma (décision 0003).
//
// Tout tourne avec le rôle applicatif tav_app (DATABASE_URL), jamais avec le
// propriétaire : la RLS se mesure là où l’application la subit. Le jeu de données
// est chargé en contexte super_admin dans UNE transaction, annulée à la fin.
//
// Toute table du jeu doit exister (T03) : une table absente fait échouer la suite.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase, connecter, poserContexte, essai } from './aide.js';
import { defautsRls, EXEMPTEES } from './cloisonnement/rls.js';
import {
  TERRITOIRES, COMMUNES, ADMINS, REFERENTIELS, TABLES, TABLES_METIER, cles, porteeDe, ligneNeuve,
} from './cloisonnement/jeu.js';

const url = urlBase('DATABASE_URL');
const sansBase = url ? false : 'DATABASE_URL absente';

const client = url ? await connecter(url) : null;
const existantes = new Set();
const colonnes = new Map(); // table → Set des colonnes

if (client) {
  const { rows } = await client.query(
    `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`,
  );
  for (const r of rows) {
    existantes.add(r.table_name);
    if (!colonnes.has(r.table_name)) colonnes.set(r.table_name, new Set());
    colonnes.get(r.table_name).add(r.column_name);
  }
  await client.query('BEGIN');
  after(async () => {
    await client.query('ROLLBACK');
    await client.end();
  });
}

// ---------------------------------------------------------------------------
// Outils
// ---------------------------------------------------------------------------
const ident = (nom) => `"${nom.replaceAll('"', '""')}"`;

async function inserer(table, valeurs) {
  const noms = Object.keys(valeurs);
  const sql = `INSERT INTO ${ident(table)} (${noms.map(ident).join(', ')})
               VALUES (${noms.map((_, i) => `$${i + 1}`).join(', ')})`;
  return client.query(sql, Object.values(valeurs));
}

// Condition « la ligne appartient à la portée k » pour la table décrite par d.
function filtre(d, k, depart = 1) {
  const p = porteeDe(k);
  if (d.colCommune) return { sql: `${ident(d.colCommune)} = $${depart}`, params: [p.commune] };
  return { sql: `${ident(d.colTerritoire)} = $${depart}`, params: [p.territoire] };
}

// Contextes testés. Chaque contexte « voit » une portée ; les autres portées
// doivent lui rester invisibles et intouchables.
const CONTEXTES = [
  ...Object.entries(COMMUNES).map(([k, c]) => ({
    nom: `admin_commune ${k}`, commune: k,
    ctx: { role: 'admin_commune', territoire: TERRITOIRES[c.territoire].id, commune: c.id, utilisateur: ADMINS[k] },
  })),
  ...Object.entries(TERRITOIRES).map(([k, tr]) => ({
    nom: `admin_territoire ${k}`, territoire: k,
    ctx: { role: 'admin_territoire', territoire: tr.id, utilisateur: ADMINS[k === 'T1' ? 'A' : 'C'] },
  })),
  ...Object.entries(COMMUNES).map(([k, c]) => ({
    nom: `public ${k}`, commune: k, public: true,
    ctx: { role: 'public', territoire: TERRITOIRES[c.territoire].id, commune: c.id },
  })),
];

// La portée k est-elle hors du périmètre du contexte x ?
//   • admin/public d’une commune : toute autre commune ; pour une table du
//     territoire, tout autre territoire ;
//   • admin du territoire : toute commune ou donnée d’un autre territoire.
// lectureTerritoire : la lecture dans le même territoire est voulue (pas l’écriture).
function horsPerimetre(x, d, k, { lecture }) {
  const p = porteeDe(k);
  const tx = x.ctx.territoire;
  if (x.territoire) return p.territoire !== tx;
  if (p.territoire !== tx) return true;
  if (d.portee === 'territoire') return false;
  if (lecture && d.lectureTerritoire) return false;
  return p.commune !== x.ctx.commune;
}

// ---------------------------------------------------------------------------
// 0. Le rôle des tests
// ---------------------------------------------------------------------------
test('les tests tournent avec tav_app, sans BYPASSRLS ni superutilisateur', { skip: sansBase }, async () => {
  const { rows } = await client.query(
    `SELECT current_user AS courant, session_user AS session, r.rolbypassrls, r.rolsuper
       FROM pg_roles r WHERE r.rolname = current_user`,
  );
  assert.equal(rows[0].courant, 'tav_app');
  assert.equal(rows[0].session, 'tav_app', 'connecté directement en tav_app, pas par SET ROLE');
  assert.equal(rows[0].rolbypassrls, false);
  assert.equal(rows[0].rolsuper, false);
});

// ---------------------------------------------------------------------------
// 1. Contrôle sur le catalogue : une table sans politique fait échouer la suite
// ---------------------------------------------------------------------------
test('le détecteur signale une table sans RLS, non forcée ou sans politique', { skip: sansBase }, async () => {
  await essai(client, async () => {
    await client.query('CREATE TEMP TABLE essai_sans_rls (commune_id uuid)');
    await client.query('CREATE TEMP TABLE essai_non_forcee (commune_id uuid)');
    await client.query('ALTER TABLE essai_non_forcee ENABLE ROW LEVEL SECURITY');
    await client.query('CREATE POLICY p ON essai_non_forcee USING (true)');
    await client.query('CREATE TEMP TABLE essai_sans_politique (commune_id uuid)');
    await client.query('ALTER TABLE essai_sans_politique ENABLE ROW LEVEL SECURITY');
    await client.query('ALTER TABLE essai_sans_politique FORCE ROW LEVEL SECURITY');
    await client.query('CREATE TEMP TABLE essai_conforme (commune_id uuid)');
    await client.query('ALTER TABLE essai_conforme ENABLE ROW LEVEL SECURITY');
    await client.query('ALTER TABLE essai_conforme FORCE ROW LEVEL SECURITY');
    await client.query('CREATE POLICY p ON essai_conforme USING (true)');
    await client.query('CREATE TEMP TABLE palette_couleur (commune_id uuid)'); // exemptée mais communale

    const { rows } = await client.query('SELECT nspname FROM pg_namespace WHERE oid = pg_my_temp_schema()');
    const defauts = await defautsRls(client, rows[0].nspname);
    assert.deepEqual(defauts, [
      'essai_non_forcee : RLS non forcée (le propriétaire la contourne)',
      'essai_sans_politique : aucune politique',
      'essai_sans_rls : RLS non activée',
      'essai_sans_rls : aucune politique',
      'palette_couleur : exemptée mais porte territoire_id ou commune_id',
    ]);
  });
});

test('toute table du schéma public a la RLS activée, forcée et au moins une politique', { skip: sansBase }, async () => {
  assert.deepEqual(await defautsRls(client, 'public'), []);
});

test('toute table métier du schéma est couverte par le jeu de cloisonnement', { skip: sansBase }, async () => {
  const couvertes = new Set(TABLES.map((d) => d.table));
  const oubliees = [...existantes].filter((tb) => !couvertes.has(tb) && !EXEMPTEES.has(tb));
  assert.deepEqual(oubliees, [], 'ajouter la table à tests/db/cloisonnement/jeu.js');
});

// ---------------------------------------------------------------------------
// 2. Chargement du jeu de données (tav_app, contexte super_admin)
// ---------------------------------------------------------------------------
const chargees = new Set();

test('jeu de données : 2 territoires, 3 communes, une ligne par table et par portée', { skip: sansBase }, async () => {
  const absentes = [...new Set([...TABLES, ...REFERENTIELS].map((d) => d.table))].filter((tb) => !existantes.has(tb));
  assert.deepEqual(absentes, [], 'tables du jeu absentes du schéma');

  await poserContexte(client, { role: 'super_admin', utilisateur: ADMINS.A });
  for (const r of REFERENTIELS) {
    if (!existantes.has(r.table)) continue;
    await essaiOuEchec(() => inserer(r.table, r.valeurs), r.table);
  }
  for (const d of TABLES) {
    if (!existantes.has(d.table)) continue;
    for (const k of cles(d)) {
      const v = d.ligne(k);
      // journal_admin : l’auteur doit être l’utilisateur du contexte.
      if (d.table === 'journal_admin') await poserContexte(client, { role: 'super_admin', utilisateur: v.utilisateur_id });
      await essaiOuEchec(() => inserer(d.table, v), `${d.table} (${k})`);
    }
    // Une commune créée reçoit les catégories de signalement de MAT (décision 0044) :
    // le jeu ne garde que sa propre ligne par commune.
    if (d.table === 'commune') await client.query('DELETE FROM signalement_categorie WHERE commune_id = ANY($1)', [Object.keys(COMMUNES).map((k) => COMMUNES[k].id)]);
    if (!d.support) chargees.add(d.table);
  }
  await poserContexte(client, { role: 'super_admin' });
  for (const d of TABLES_METIER.filter((x) => chargees.has(x.table))) {
    for (const k of cles(d)) {
      const f = filtre(d, k);
      const extra = d.table === 'publication' ? ` AND canal = 'commune'` : '';
      const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${ident(d.table)} WHERE ${f.sql}${extra}`, f.params);
      assert.equal(rows[0].n, 1, `${d.table} : une ligne attendue pour ${k}`);
    }
  }
});

async function essaiOuEchec(fn, quoi) {
  try {
    await client.query('SAVEPOINT charge');
    await fn();
    await client.query('RELEASE SAVEPOINT charge');
  } catch (e) {
    await client.query('ROLLBACK TO SAVEPOINT charge');
    throw new Error(`chargement de ${quoi} refusé : ${e.message}`, { cause: e });
  }
}

// ---------------------------------------------------------------------------
// 3. Sans contexte, toute table métier renvoie 0 ligne
// ---------------------------------------------------------------------------
for (const tb of [...new Set(TABLES_METIER.map((d) => d.table))]) {
  test(`sans contexte : ${tb} renvoie 0 ligne`, { skip: sansBase }, async () => {
    await poserContexte(client, {});
    const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${ident(tb)}`);
    assert.equal(rows[0].n, 0);
  });
}


// ---------------------------------------------------------------------------
// 4. Matrice : chaque contexte face à chaque portée qui n’est pas la sienne
// ---------------------------------------------------------------------------
for (const d of TABLES_METIER) {
  const libelle = d.table === 'publication' ? 'publication (canal commune)' : d.table;
  test(`${libelle} : hors de son périmètre, on ne lit, ne modifie, ne supprime ni ne crée rien`,
    { skip: sansBase }, async () => {
      assert.ok(chargees.has(d.table), 'jeu de données non chargé pour cette table');
      const echecs = [];
      for (const x of CONTEXTES) {
        for (const k of cles(d)) {
          const f = filtre(d, k);
          const extra = d.table === 'publication' ? ` AND canal = 'commune'` : '';
          const ou = `${f.sql}${extra}`;

          if (horsPerimetre(x, d, k, { lecture: true })) {
            await poserContexte(client, x.ctx);
            const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${ident(d.table)} WHERE ${ou}`, f.params);
            if (rows[0].n !== 0) echecs.push(`${x.nom} LIT ${rows[0].n} ligne(s) de ${k}`);
          }
          if (!horsPerimetre(x, d, k, { lecture: false })) continue;

          const col = d.colCommune ?? d.colTerritoire;
          for (const [op, sql] of [
            ['MODIFIE', `UPDATE ${ident(d.table)} SET ${ident(col)} = ${ident(col)} WHERE ${ou}`],
            ['SUPPRIME', `DELETE FROM ${ident(d.table)} WHERE ${ou}`],
          ]) {
            const n = await essai(client, async () => {
              await poserContexte(client, x.ctx);
              return (await client.query(sql, f.params)).rowCount;
            }).catch((e) => (e.code === '42501' ? 0 : Promise.reject(e)));
            if (n !== 0) echecs.push(`${x.nom} ${op} ${n} ligne(s) de ${k}`);
          }

          const refus = await essai(client, async () => {
            await poserContexte(client, x.ctx);
            await inserer(d.table, ligneNeuve(d, k, x.ctx.utilisateur ?? null));
            return null;
          }).catch((e) => e);
          if (refus === null) echecs.push(`${x.nom} CRÉE une ligne dans ${k}`);
          else if (refus.code !== '42501') echecs.push(`${x.nom} → INSERT dans ${k} refusé pour une autre raison que la RLS : ${refus.message}`);
        }
      }
      assert.deepEqual(echecs, []);
    });
}

// ---------------------------------------------------------------------------
// 5. Garde-fou : la matrice mesure quelque chose
// ---------------------------------------------------------------------------
// Un admin de sa commune voit sa propre ligne : sinon « 0 ligne de B » serait
// vrai pour une table vide ou une politique qui refuse tout, et ne prouverait rien.
for (const d of TABLES_METIER.filter((x) => x.portee === 'commune')) {
  const libelle = d.table === 'publication' ? 'publication (canal commune)' : d.table;
  test(`${libelle} : le super_admin voit les 3 communes (la matrice n’est pas vide)`,
    { skip: sansBase }, async () => {
      assert.ok(chargees.has(d.table), 'jeu de données non chargé pour cette table');
      await poserContexte(client, { role: 'super_admin' });
      const ids = Object.values(COMMUNES).map((c) => c.id);
      const extra = d.table === 'publication' ? ` AND canal = 'commune'` : '';
      const { rows } = await client.query(
        `SELECT count(DISTINCT ${ident(d.colCommune)})::int AS n FROM ${ident(d.table)} WHERE ${ident(d.colCommune)} = ANY($1)${extra}`,
        [ids],
      );
      assert.equal(rows[0].n, 3);
    });
}

if (client) {
  // Les lignes d’une table qui n’est qu’en lecture côté habitant doivent rester
  // lisibles par son admin : vérifié commune par commune, pour les contextes admin.
  test('chaque admin de commune lit sa propre ligne là où il a un droit de lecture', async () => {
    // push_abonnement : lu par les tâches seules ; anomalie : par le super-admin seul ;
    // service_cible : par l’intercommunalité seule (T26, la mairie ne gère pas les services) ;
    // annuaire_demande : par les fonctions d’entrée seules (empreintes des codes, T31).
    const aVerifier = TABLES_METIER.filter((d) => d.portee === 'commune'
      && !['push_abonnement', 'anomalie', 'service_cible', 'annuaire_demande'].includes(d.table));
    assert.ok(aVerifier.every((d) => chargees.has(d.table)), 'jeu de données non chargé');
    const manquants = [];
    for (const d of aVerifier) {
      for (const [k, c] of Object.entries(COMMUNES)) {
        await poserContexte(client, { role: 'admin_commune', territoire: TERRITOIRES[c.territoire].id, commune: c.id, utilisateur: ADMINS[k] });
        const f = filtre(d, k);
        const extra = d.table === 'publication' ? ` AND canal = 'commune'` : '';
        const { rows } = await client.query(`SELECT count(*)::int AS n FROM ${ident(d.table)} WHERE ${f.sql}${extra}`, f.params);
        if (rows[0].n !== 1) manquants.push(`${d.table} : admin ${k} lit ${rows[0].n} ligne(s) de sa commune`);
      }
    }
    assert.deepEqual(manquants, []);
  });
}
