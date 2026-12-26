// Jeu de démonstration (lib/demo.js) : ouvrir une commune de plus ne
// redistribue pas les jeux déjà écrits ; la nouvelle venue reçoit le jeu libre.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { urlBase } from './aide.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { attacherPhotosDemo, communesDemo, piocher, idDemo, JEUX_DEMO, PHOTOS_DEMO, PHOTOS_OBJETS_DEMO } from '../../lib/demo.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const pool = url ? creerPool(url) : null;
after(() => pool?.fermer());

test('chaque photo de démonstration a son fichier', async () => {
  for (const code of Object.keys(PHOTOS_DEMO)) {
    assert.ok((await readFile(new URL(`../../data/demo/actu-${code}.jpg`, import.meta.url))).length > 0, code);
  }
  for (const code of Object.keys(PHOTOS_OBJETS_DEMO)) {
    assert.ok((await readFile(new URL(`../../data/demo/objet-${code}.jpg`, import.meta.url))).length > 0, code);
  }
});

test('tirage : stable, sans doublon, différent selon la commune', () => {
  const codes = Object.keys(PHOTOS_DEMO);
  assert.deepEqual(piocher('un', codes, 3), piocher('un', [...codes].reverse(), 3));
  assert.equal(new Set(piocher('un', codes, 3)).size, 3);
  assert.ok(new Set([...'abcdefgh'].map((s) => piocher(s, codes, 3).join())).size > 4);
});

test('une troisième commune ouverte reçoit le jeu C, les deux premières gardent le leur, la quatrième pioche', opts, async () => {
  // Tout se passe dans une transaction annulée : rien ne reste en base.
  const annuler = new Error('annulation voulue');
  await assert.rejects(withContext(pool, { role: 'super_admin' }, async (q) => {
    await q.query("UPDATE commune SET statut = 'suspendue' WHERE statut IN ('active', 'en_arrivee')");
    const { rows: [t] } = await q.query("INSERT INTO territoire (siren, nom, fictif) VALUES ('999000990', 'Démo', true) RETURNING id");
    const ids = {};
    for (const [i, nom] of ['Alpha', 'Mu', 'Rho'].entries()) {
      const { rows: [c] } = await q.query(
        `INSERT INTO commune (territoire_id, code_insee, nom, slug, statut, fictive)
         VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
        [t.id, `9899${i}`, nom, `demo-${nom.toLowerCase()}`, i === 0 ? 'importee' : 'en_arrivee'],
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
    const { rows: [z] } = await q.query(
      `INSERT INTO commune (territoire_id, code_insee, nom, slug, statut, fictive)
       VALUES ($1, '98999', 'Zeta', 'demo-zeta', 'en_arrivee', true) RETURNING id`, [t.id],
    );
    assert.deepEqual(await jeux(), { Mu: 'A', Rho: 'B', Alpha: 'C', Zeta: null });

    // Photos : chacune dans l’espace de SA commune ; un échec n’empêche pas les autres.
    // tav_app ne peut pas changer l’environnement (migration 0015) : simulé.
    const qr = { query: (sql, p) => (sql.includes('app.environnement()') ? { rows: [{ env: 'recette' }] } : q.query(sql, p)) };
    await q.query(
      `INSERT INTO publication (id, territoire_id, commune_id, canal, type, titre, corps, statut, publie_le)
       VALUES ($1, $2, $3, 'commune', 'actualite', 'x', 'x', 'publiee', now())`, [idDemo('actu:demo-zeta:C-1'), t.id, z.id],
    );
    const envoyes = [];
    const stockage = { decrire: async () => null, urlEnvoi: (cle) => ({ url: cle, en_tetes: {} }) };
    const f = async (cle) => { envoyes.push(cle); return { ok: envoyes.length !== 1, status: 503 }; };
    const refus = [];
    const options = { f, journal: (l) => refus.push(l) };
    assert.equal(await attacherPhotosDemo(qr, stockage, options), 2);
    assert.equal(refus.length, 1);
    assert.equal(await attacherPhotosDemo(qr, stockage, options), 1, 'la photo en échec est retentée');
    assert.equal(await attacherPhotosDemo(qr, stockage, options), 0, 'rejouable');
    const { rows: [m] } = await q.query('SELECT m.commune_id, m.texte_alt FROM publication p JOIN media m ON m.id = p.photos[1] WHERE p.id = $1', [idDemo('actu:demo-zeta:C-1')]);
    assert.deepEqual(m, { commune_id: z.id, texte_alt: PHOTOS_DEMO['C-1'] });

    // Objets trouvés : une illustration chacun, sauf l’objet déjà rendu.
    for (const [code, rendu] of [['B-1', false], ['B-3', true]]) {
      await q.query(`INSERT INTO objet_trouve (id, territoire_id, commune_id, nom, trouve_le, rendu) VALUES ($1, $2, $3, 'x', '2026-01-01', $4)`, [idDemo(`objet:demo-zeta:${code}`), t.id, z.id, rendu]);
    }
    assert.equal(await attacherPhotosDemo(qr, stockage, options), 1);
    assert.equal(await attacherPhotosDemo(qr, stockage, options), 0, 'rejouable');
    const { rows: [o] } = await q.query('SELECT m.commune_id, m.texte_alt, m.cle_objet FROM objet_trouve o JOIN media m ON m.id = o.photo_media WHERE o.commune_id = $1', [z.id]);
    assert.deepEqual([o.commune_id, o.texte_alt], [z.id, PHOTOS_OBJETS_DEMO['B-1']]);
    assert.match(o.cle_objet, /^t\/999000990\/c\/98999\/objet\/.+\.jpg$/);
    throw annuler;
  }), (e) => { if (e !== annuler) throw e; return true; });
});
