// Urbanisme (T17, BF-28, BF-33) : zone du Géoportail au point demandé, lien
// vers le document officiel, contact de la mairie ; commune sans PLU ⇒ message
// dédié ; seul le super-admin modifie `plu_regle` (RLS).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { appeler } from './http.js';
import { construireApp } from '../../app.js';
import { creerPool, withContext } from '../../db/contexte.js';
import { sourcesFictives } from '../fixtures/sources-fiche.js';
import { sourcesEnvHorsLigne } from '../fixtures/environnement.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };
const T = uid(9101); const A = uid(9111); const B = uid(9112); const RNU = uid(9113); const U = uid(9141);
const HOTE = 'urbanisme.essai.invalid';
const ADMINS = {
  super: { utilisateur_id: U, role: 'super_admin', territoire_id: null, commune_id: null },
  communeA: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
};
// Un point de la commune voisine (partition d’une autre commune), et un point en zone N.
const ZONES = {
  '47.85,1.85': { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { libelle: 'UA', libelong: 'Zone urbaine', urlfic: 'https://essai.invalid/voisine-ua.pdf', partition: 'DU_99999' } }] },
  '47.82,1.81': { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { libelle: 'N', libelong: 'Zone naturelle', urlfic: 'https://essai.invalid/reglement-n.pdf', partition: 'DU_99911' } }] },
};

let pool; let serveur; let port;
async function nettoyer(c) {
  await c.query('DELETE FROM plu_regle WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM commune_fiche WHERE territoire_id = $1', [T]);
  await c.query('DELETE FROM domaine WHERE territoire_id = $1', [T]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000911', 'Urbanisme', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut, latitude, longitude) VALUES
                     ($1, $4, '99911', 'Urba A', 'urba-a', true, 'active', 47.8, 1.8),
                     ($2, $4, '99912', 'Urba B', 'urba-b', true, 'active', 47.9, 1.9),
                     ($3, $4, '99913', 'Urba RNU', 'urba-rnu', true, 'active', 47.7, 1.7) ON CONFLICT (id) DO NOTHING`, [A, B, RNU, T]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'urbanisme-9141@essai.invalid', 'Admin urbanisme') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/urba-a/', $2, $3, 'provisoire'), ($1, '/urba-b/', $2, $4, 'provisoire'), ($1, '/urba-rnu/', $2, $5, 'provisoire')`, [HOTE, T, A, B, RNU]);
    await c.query(`INSERT INTO commune_fiche (commune_id, territoire_id, telephone, email, urbanisme_contact, sans_plu) VALUES
                     ($1, $3, '01 00 00 00 01', 'mairie-a@essai.invalid', 'Service urbanisme, le mardi', false),
                     ($2, $3, '01 00 00 00 03', null, null, true)`, [A, RNU, T]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    sourcesFiche: sourcesFictives({ zones: ZONES }), sourcesEnvironnement: sourcesEnvHorsLigne, envoyerMail: async () => {},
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

const habitant = async (slug, requete = '') => {
  const r = await appeler(port, { hote: HOTE, chemin: `/${slug}/api/urbanisme${requete}` });
  return { status: r.status, corps: JSON.parse(r.corps) };
};
const admin = (qui, corps) => fetch(`http://127.0.0.1:${port}/api/admin/plateforme/plu`, {
  method: 'POST', headers: { 'x-essai': qui, 'content-type': 'application/json' }, body: JSON.stringify(corps),
}).then(async (r) => ({ status: r.status, corps: await r.json() }));
const REGLE = {
  commune_id: A, zone: 'UA', document_url: 'https://essai.invalid/plu-a.pdf', approuve_le: '2024-03-01',
  regles: [{ titre: 'Hauteur', texte: 'Règle fictive de hauteur.' }, { titre: 'Clôtures', texte: 'Règle fictive de clôture.' }],
};

test('zone au point de la mairie, lien officiel et contact ; sans règles saisies, rien d’inventé', opts, async () => {
  const r = await habitant('urba-a');
  assert.equal(r.status, 200);
  assert.deepEqual(r.corps.zone, { etat: 'ok', code: 'UA', libelle: 'Zone urbaine ancienne', lien: 'https://essai.invalid/reglement-ua.pdf' });
  assert.equal(r.corps.document, 'https://essai.invalid/reglement-ua.pdf');
  assert.deepEqual(r.corps.contact, { telephone: '01 00 00 00 01', email: 'mairie-a@essai.invalid', urbanisme: 'Service urbanisme, le mardi' });
  assert.equal(r.corps.regles, null);
});

test('zone au point demandé ; point d’une autre commune ⇒ « hors commune », sans nos règles', opts, async () => {
  const n = await habitant('urba-a', '?latitude=47.82&longitude=1.81');
  assert.equal(n.corps.zone.code, 'N');
  const voisine = await habitant('urba-a', '?latitude=47.85&longitude=1.85');
  assert.equal(voisine.corps.zone.etat, 'hors_commune');
  assert.equal(voisine.corps.regles, null);
  assert.equal((await habitant('urba-a', '?latitude=abc&longitude=1')).status, 400);
});

test('commune sans PLU : message dédié, aucune zone demandée', opts, async () => {
  const r = await habitant('urba-rnu');
  assert.equal(r.corps.sans_plu, true);
  assert.equal(r.corps.zone, null);
  assert.equal(r.corps.contact.telephone, '01 00 00 00 03');
  // Fiche non renseignée : « sans PLU » inconnu (null), contact indisponible (null), jamais inventé.
  const b = await habitant('urba-b');
  assert.equal(b.corps.sans_plu, null);
  assert.deepEqual(b.corps.contact, { telephone: null, email: null, urbanisme: null });
});

test('règles par zone : saisies par le super-admin, la dernière approbation l’emporte', opts, async () => {
  assert.equal((await admin('super', REGLE)).status, 200);
  assert.equal((await admin('super', { ...REGLE, approuve_le: '2026-06-01', regles: [{ titre: 'Hauteur', texte: 'Nouvelle règle fictive.' }] })).status, 200);
  const r = await habitant('urba-a');
  assert.equal(r.corps.regles.approuve_le, '2026-06-01');
  assert.deepEqual(r.corps.regles.regles, [{ titre: 'Hauteur', texte: 'Nouvelle règle fictive.' }]);
  assert.equal(r.corps.document, 'https://essai.invalid/plu-a.pdf');
  // Les règles de A ne valent pas pour B.
  assert.equal((await habitant('urba-b')).corps.regles, null);
  assert.equal((await admin('super', { ...REGLE, document_url: 'http://pas-https.invalid' })).status, 400);
});

test('seul le super-admin modifie plu_regle : la route refuse la mairie, la base aussi', opts, async () => {
  assert.equal((await admin('communeA', REGLE)).status, 403);
  const ctx = { role: 'admin_commune', territoire: T, commune: A, utilisateur: U };
  await assert.rejects(withContext(pool, ctx, (q) => q.query(
    `INSERT INTO plu_regle (territoire_id, commune_id, zone, regles, document_url, approuve_le) VALUES ($1, $2, 'UB', '[]', 'https://essai.invalid/x.pdf', '2026-01-01')`, [T, A],
  )), /row-level security/);
  const n = await withContext(pool, ctx, (q) => q.query(`UPDATE plu_regle SET regles = '[]' WHERE commune_id = $1`, [A]).then((x) => x.rowCount));
  assert.equal(n, 0);
  const terr = { role: 'admin_territoire', territoire: T, utilisateur: U };
  const m = await withContext(pool, terr, (q) => q.query(`DELETE FROM plu_regle WHERE commune_id = $1`, [A]).then((x) => x.rowCount));
  assert.equal(m, 0, 'l’admin du territoire non plus');
});
