// Schéma, rôles et droits (T03) — contrôles sur le catalogue, avec le rôle tav_app.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase, connecter, poserContexte, essai } from './aide.js';
import { defautsFk } from './cloisonnement/fk.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const client = url ? await connecter(url) : null;
// Une transaction pour toute la suite, annulée à la fin : rien ne reste en base.
if (client) {
  await client.query('BEGIN');
  after(async () => {
    await client.query('ROLLBACK');
    await client.end();
  });
}

test('tav_app n’a ni BYPASSRLS, ni superutilisateur, ni la propriété d’une table ou d’une fonction', opts, async () => {
  const { rows: [r] } = await client.query(
    `SELECT rolbypassrls, rolsuper, rolcreaterole, rolcreatedb FROM pg_roles WHERE rolname = 'tav_app'`,
  );
  assert.deepEqual(r, { rolbypassrls: false, rolsuper: false, rolcreaterole: false, rolcreatedb: false });
  const { rows } = await client.query(
    `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE pg_get_userbyid(c.relowner) = 'tav_app' AND n.nspname NOT IN ('pg_catalog', 'information_schema')
        AND n.nspname NOT LIKE 'pg_temp%' AND n.nspname NOT LIKE 'pg_toast%'
     UNION ALL
     SELECT p.proname FROM pg_proc p WHERE pg_get_userbyid(p.proowner) = 'tav_app'`,
  );
  assert.deepEqual(rows, []);
  const membre = await client.query(
    `SELECT b.rolname FROM pg_auth_members m JOIN pg_roles a ON a.oid = m.member JOIN pg_roles b ON b.oid = m.roleid
      WHERE a.rolname = 'tav_app'`,
  );
  assert.deepEqual(membre.rows, [], 'tav_app ne doit hériter d’aucun rôle (le propriétaire, notamment)');
});

test('tav_app ne crée rien dans le schéma public', opts, async () => {
  await essai(client, async () => {
    await assert.rejects(client.query('CREATE TABLE intrusion (id int)'), { code: '42501' });
  });
});

test('liens, sessions, demandes de lien : aucun accès direct par tav_app ; journal en ajout seul', opts, async () => {
  for (const tb of ['lien_connexion', 'session', 'limite_connexion']) {
    await essai(client, () => assert.rejects(client.query(`SELECT 1 FROM ${tb}`), { code: '42501' }));
  }
  await essai(client, () => assert.rejects(client.query('UPDATE journal_admin SET action = action'), { code: '42501' }));
  await essai(client, () => assert.rejects(client.query('DELETE FROM journal_admin'), { code: '42501' }));
});

test('le détecteur de FK signale une FK simple vers une donnée communale', opts, async () => {
  await essai(client, async () => {
    await client.query(`CREATE TEMP TABLE commune (id uuid PRIMARY KEY, territoire_id uuid, UNIQUE (id, territoire_id))`);
    await client.query(`CREATE TEMP TABLE media (id uuid PRIMARY KEY, territoire_id uuid, commune_id uuid,
                          UNIQUE (id, commune_id), FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id))`);
    await client.query(`CREATE TEMP TABLE fiche_simple (territoire_id uuid, commune_id uuid REFERENCES commune,
                          photo uuid REFERENCES media)`);
    await client.query(`CREATE TEMP TABLE fiche_ok (territoire_id uuid, commune_id uuid, photo uuid,
                          FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id),
                          FOREIGN KEY (photo, commune_id) REFERENCES media (id, commune_id))`);
    const { rows } = await client.query('SELECT nspname FROM pg_namespace WHERE oid = pg_my_temp_schema()');
    assert.deepEqual(await defautsFk(client, rows[0].nspname), [
      'fiche_simple : aucune FK (commune_id, territoire_id) → commune (id, territoire_id)',
      'fiche_simple.commune_id → commune : la clé doit inclure territoire_id',
      'fiche_simple.photo → media : FK simple, la clé doit inclure commune_id',
    ]);
  });
});

test('toute FK vers une donnée communale est composite (…, commune_id)', opts, async () => {
  assert.deepEqual(await defautsFk(client, 'public'), []);
});

test('une FK composite refuse de rattacher la photo de B à un signalement de A', opts, async () => {
  const { rows } = await client.query(
    `SELECT count(*)::int AS n FROM pg_constraint co JOIN pg_class l ON l.oid = co.conrelid
      WHERE l.relname = 'signalement' AND co.contype = 'f'
        AND pg_get_constraintdef(co.oid) LIKE 'FOREIGN KEY (photo_media, commune_id) REFERENCES media(id, commune_id)%'`,
  );
  assert.equal(rows[0].n, 1);
});

test('resoudre_domaine répond sans contexte ; suivi_signalement ne vaut que sur sa commune', opts, async () => {
  await essai(client, async () => {
    const t = '00000000-0000-4000-8000-0000000000a1';
    const a = '00000000-0000-4000-8000-0000000000a2';
    const b = '00000000-0000-4000-8000-0000000000a3';
    await poserContexte(client, { role: 'super_admin' });
    await client.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000009', 'Essai', true)`, [t]);
    await client.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive) VALUES
                          ($1, $3, '99091', 'Essai A', 'essai-a', true), ($2, $3, '99092', 'Essai B', 'essai-b', true)`, [a, b, t]);
    await client.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                          ('essai.invalid', '/essai-a/', $1, $2, 'provisoire'), ('a.essai.invalid', '/', $1, $2, 'propre')`, [t, a]);
    await client.query(`INSERT INTO signalement_categorie (id, territoire_id, commune_id, libelle, ordre)
                          VALUES ('00000000-0000-4000-8000-0000000000a4', $1, $2, 'Voirie', 1)`, [t, a]);
    await client.query(`INSERT INTO signalement (territoire_id, commune_id, categorie_id, description, suivi_jeton_hash)
                          VALUES ($1, $2, '00000000-0000-4000-8000-0000000000a4', 'Essai', '\\x01')`, [t, a]);

    await poserContexte(client, {});
    const r1 = await client.query(`SELECT * FROM app.resoudre_domaine('ESSAI.invalid', '/essai-a/actus')`);
    assert.equal(r1.rows[0]?.commune_id, a);
    assert.equal(r1.rows[0].chemin, '/essai-a/');
    const r2 = await client.query(`SELECT * FROM app.resoudre_domaine('a.essai.invalid', '/')`);
    assert.equal(r2.rows[0]?.commune_id, a);
    const r3 = await client.query(`SELECT * FROM app.resoudre_domaine('inconnu.invalid', '/')`);
    assert.equal(r3.rows.length, 0);
    // La politique réservée au propriétaire ne profite pas à tav_app.
    const r4 = await client.query('SELECT count(*)::int AS n FROM domaine');
    assert.equal(r4.rows[0].n, 0);

    await poserContexte(client, { role: 'public', territoire: t, commune: a });
    assert.equal((await client.query(`SELECT * FROM app.suivi_signalement('\\x01')`)).rows.length, 1);
    await poserContexte(client, { role: 'public', territoire: t, commune: b });
    assert.equal((await client.query(`SELECT * FROM app.suivi_signalement('\\x01')`)).rows.length, 0);
  });
});
