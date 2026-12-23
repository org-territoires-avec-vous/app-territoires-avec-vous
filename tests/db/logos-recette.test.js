// Logos de recette (lib/logos-recette.js, décision 0086) : posés une fois, dans
// l’espace de la commune, jamais par-dessus le logo d’une mairie.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { urlBase } from './aide.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { installerLogosRecette, nomCourt } from '../../lib/logos-recette.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const pool = url ? creerPool(url) : null;
after(() => pool?.fermer());
const dossier = new URL('../../data/logos-recette/', import.meta.url);

test('chaque logo a son icône : PNG 512 × 512', async () => {
  const noms = await readdir(dossier);
  const logos = noms.filter((n) => !n.endsWith('-icone.png'));
  assert.ok(logos.length > 0);
  assert.equal(noms.length, logos.length * 2);
  for (const n of logos) {
    const o = await readFile(new URL(n.replace('.png', '-icone.png'), dossier));
    assert.equal(o.toString('latin1', 1, 4), 'PNG', n);
    assert.deepEqual([o.readUInt32BE(16), o.readUInt32BE(20)], [512, 512], n);
  }
});

test('nom court : mots entiers, 12 caractères au plus', () => {
  const cas = { Dry: 'Dry', 'Mareau-aux-Prés': 'Mareau', 'Beauce la Romaine': 'Beauce', 'Saint-Laurent-des-Bois': 'St-Laurent', 'Lailly-en-Val': 'Lailly' };
  for (const [nom, attendu] of Object.entries(cas)) assert.equal(nomCourt(nom), attendu);
});

test('installation : une commune sans logo, pas celle qui en a un ; rejouable ; un retrait est respecté', opts, async () => {
  const annuler = new Error('annulation voulue');
  await assert.rejects(withContext(pool, { role: 'super_admin' }, async (q) => {
    const slugs = (await readdir(dossier)).filter((n) => !n.endsWith('-icone.png')).map((n) => n.slice(0, -4)).slice(0, 2);
    const { rows: [t] } = await q.query("INSERT INTO territoire (siren, nom, fictif) VALUES ('999000991', 'Logos', true) RETURNING id");
    const ids = [];
    for (const [i, slug] of slugs.entries()) {
      const { rows: [c] } = await q.query(
        `INSERT INTO commune (territoire_id, code_insee, nom, slug, statut, fictive) VALUES ($1, $2, $3, $4, 'en_arrivee', true) RETURNING id`,
        [t.id, `9898${i}`, `Logo ${i}`, slug],
      );
      ids.push(c.id);
    }
    // La seconde commune a déjà envoyé son logo.
    const { rows: [m] } = await q.query(
      `INSERT INTO media (territoire_id, commune_id, cle_objet, type_mime, taille_octets) VALUES ($1, $2, 'essai/logo', 'image/png', 1) RETURNING id`, [t.id, ids[1]],
    );
    await q.query(
      `INSERT INTO commune_identite (commune_id, territoire_id, nom_app, nom_court, palette, logo_media)
       VALUES ($1, $2, 'Choisi', 'Choisi', (SELECT code FROM palette_couleur LIMIT 1), $3)`, [ids[1], t.id, m.id],
    );
    const qr = (env) => ({ query: (sql, p) => (sql.includes('app.environnement()') ? { rows: [{ env }] } : q.query(sql, p)) });
    const stockage = { decrire: async () => null, urlEnvoi: (cle) => ({ url: cle, en_tetes: {} }) };
    const envoyes = [];
    let panne = true;
    const options = { f: async (cle) => { envoyes.push(cle); return { ok: !panne, status: 503 }; }, journal: () => {} };
    assert.deepEqual(await installerLogosRecette(qr('production'), stockage, options), [], 'recette seulement');
    assert.deepEqual(await installerLogosRecette(qr('recette'), stockage, options), [], 'stockage en panne : rien d’écrit');
    panne = false;
    assert.deepEqual(await installerLogosRecette(qr('recette'), stockage, options), ['Logo 0']);
    const { rows } = await q.query(
      `SELECT i.nom_app, l.commune_id AS l, ic.commune_id AS ic, i.logo_media FROM commune_identite i
        LEFT JOIN media l ON l.id = i.logo_media LEFT JOIN media ic ON ic.id = i.icone_media
       WHERE i.commune_id = ANY($1) ORDER BY i.nom_app`, [ids],
    );
    assert.deepEqual(rows.map((r) => [r.nom_app, r.l, r.ic]), [['Choisi', ids[1], null], ['Logo 0 Avec Toi', ids[0], ids[0]]]);
    assert.equal(rows[0].logo_media, m.id, 'logo de la mairie intact');
    await q.query('UPDATE commune_identite SET logo_media = NULL, icone_media = NULL WHERE commune_id = $1', [ids[0]]);
    assert.deepEqual(await installerLogosRecette(qr('recette'), stockage, options), [], 'retiré par la mairie : ne revient pas');
    throw annuler;
  }), (e) => { if (e !== annuler) throw e; return true; });
});
