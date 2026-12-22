// Jeu de démonstration (lib/demo.js) : ouvrir une commune de plus ne
// redistribue pas les jeux déjà écrits ; la nouvelle venue reçoit le jeu libre.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { urlBase } from './aide.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { communesDemo, idDemo, JEUX_DEMO, PHOTOS_DEMO } from '../../lib/demo.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const pool = url ? creerPool(url) : null;
after(() => pool?.fermer());

test('chaque photo de démonstration a son fichier', async () => {
  for (const code of Object.keys(PHOTOS_DEMO)) {
    assert.ok((await readFile(new URL(`../../data/demo/actu-${code}.jpg`, import.meta.url))).length > 0, code);
  }
});

test('une troisième commune ouverte reçoit le jeu C, les deux premières gardent le leur', opts, async () => {
  // Tout se passe dans une transaction annulée : rien ne reste en base.
  const annuler = new Error('annulation voulue');
  await assert.rejects(withContext(pool, { role: 'super_admin' }, async (q) => {
    await q.query("UPDATE commune SET statut = 'suspendue' WHERE statut IN ('active', 'en_arrivee')");
    const { rows: [t] } = await q.query("INSERT INTO territoire (siren, nom, fictif) VALUES ('999000871', 'Démo', true) RETURNING id");
    const ids = {};
    for (const [i, nom] of ['Alpha', 'Mu', 'Rho'].entries()) {
      const { rows: [c] } = await q.query(
        `INSERT INTO commune (territoire_id, code_insee, nom, slug, statut, fictive)
         VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
        [t.id, `9887${i}`, nom, `demo-${nom.toLowerCase()}`, i === 0 ? 'importee' : 'en_arrivee'],
      );
      ids[nom] = c.id;
    }
    const jeux = async () => Object.fromEntries((await communesDemo(q)).map((c) => [c.nom, c.jeu]));
    assert.deepEqual(await jeux(), { Mu: 'A', Rho: 'B' });
    for (const [jeu, nom] of [['A', 'Mu'], ['B', 'Rho']]) {
      await q.query(
        `INSERT INTO publication (id, territoire_id, commune_id, canal, type, titre, corps, statut, publie_le)
         VALUES ($1, $2, $3, 'commune', 'actualite', 'x', 'x', 'publiee', now())`, [idDemo(`actu:${jeu}:0`), t.id, ids[nom]],
      );
    }
    // Alpha passe devant les deux autres dans l’ordre alphabétique.
    await q.query("UPDATE commune SET statut = 'en_arrivee' WHERE id = $1", [ids.Alpha]);
    assert.deepEqual(await jeux(), { Mu: 'A', Rho: 'B', Alpha: 'C' });
    assert.equal(JEUX_DEMO.length, 3);
    throw annuler;
  }), (e) => { if (e !== annuler) throw e; return true; });
});
