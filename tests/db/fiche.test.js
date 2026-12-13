// Fiche commune préremplie à l’activation (T10) : sources fictives, panne
// nommée, état « à vérifier » jusqu’à validation, rien d’écrasé ensuite, et
// cloisonnement (A ne voit ni ne valide la fiche de B).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesFictives } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(9001);
const A = uid(9011); const B = uid(9012);
const U = uid(9041);
const ADMINS = {
  territoire: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T, commune_id: null },
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
};

let pool; let base;
const serveurs = [];
let sources = sourcesFictives();

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000901', 'Fiche', true) ON CONFLICT (id) DO NOTHING`, [T]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, latitude, longitude) VALUES
                     ($1, $3, '99901', 'Fiche A', 'fiche-a', true, 47.8, 1.7), ($2, $3, '99902', 'Fiche B', 'fiche-b', true, null, null)
                   ON CONFLICT (id) DO NOTHING`, [A, B, T]);
    await c.query(`UPDATE commune SET statut = 'importee' WHERE id = ANY($1)`, [[A, B]]);
    await c.query('DELETE FROM commune_fiche WHERE territoire_id = $1', [T]);
  });
  pool = creerPool(url);
  const s = construireApp({
    pool,
    hotePlateforme: '127.0.0.1',
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    // Les sources sont relues à chaque appel : un test peut en faire tomber une.
    sourcesFiche: { annuaire: (c) => sources.annuaire(c), rne: (c) => sources.rne(c), gpu: (c) => sources.gpu(c) },
    envoyerMail: async () => {},
    recupererEpci: async () => { throw new Error('hors ligne'); },
  }).listen(0);
  serveurs.push(s);
  base = `http://127.0.0.1:${s.address().port}`;
});

after(async () => {
  if (opts.skip) return;
  for (const s of serveurs) { s.closeAllConnections(); s.close(); }
  await pool?.fermer();
  await enSuperAdmin(url, (c) => c.query('DELETE FROM commune_fiche WHERE territoire_id = $1', [T]));
});

const api = async (qui, chemin, corps = null) => {
  const r = await fetch(base + chemin, {
    method: corps ? 'POST' : 'GET',
    headers: { 'x-essai': qui, ...(corps ? { 'content-type': 'application/json' } : {}) },
    body: corps ? JSON.stringify(corps) : undefined,
  });
  return { status: r.status, corps: await r.json() };
};

test('activation : fiche préremplie, chaque champ avec sa source et « à vérifier »', opts, async () => {
  const r = await api('territoire', `/api/admin/territoire/communes/${A}/activer`, {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.corps.sources.map((s) => s.etat), ['ok', 'ok', 'ok']);
  assert.deepEqual(r.corps.prerempli.sort(), ['adresse_mairie', 'elus', 'email', 'horaires', 'plu_lien', 'plu_zone_mairie', 'sans_plu', 'site_internet', 'telephone']);

  const { corps: f } = await api('A', '/api/admin/fiche');
  assert.equal(f.champs.horaires.valeur[0].du, 'Lundi');
  assert.equal(f.champs.horaires.source, 'Annuaire de l’administration');
  assert.equal(f.champs.elus.source, 'Répertoire national des élus');
  assert.equal(f.champs.plu_zone_mairie.source, 'Géoportail de l’Urbanisme');
  for (const k of Object.keys(f.champs)) assert.equal(f.champs[k].etat, 'a_verifier', k);
  assert.equal(f.verifiee_le, null);
});

test('activation avec une source en panne : la commune est activée, la source est nommée', opts, async () => {
  sources = sourcesFictives({ enPanne: ['rne', 'gpu'] });
  try {
    const r = await api('territoire', `/api/admin/territoire/communes/${B}/activer`, {});
    assert.equal(r.status, 200);
    assert.equal(r.corps.statut, 'en_arrivee');
    const pannes = r.corps.sources.filter((s) => s.etat === 'indisponible').map((s) => s.libelle);
    assert.deepEqual(pannes, ['Répertoire national des élus', 'Géoportail de l’Urbanisme']);
    // La console (fiche vue du territoire) nomme les sources manquantes.
    const { corps: f } = await api('territoire', `/api/admin/territoire/communes/${B}/fiche`);
    assert.deepEqual(f.sources.filter((s) => s.etat === 'indisponible').map((s) => s.source), ['rne', 'gpu']);
    assert.deepEqual(f.champs.elus, { valeur: null, source: null, lu_le: null, etat: 'indisponible' });
    assert.equal(f.champs.telephone.etat, 'a_verifier');
  } finally {
    sources = sourcesFictives();
  }
});

test('validation : les champs vérifiés ne sont plus « à vérifier » ni écrasés', opts, async () => {
  assert.equal((await api('A', '/api/admin/fiche/valider', { champs: ['inconnu'] })).status, 400);
  const v = await api('A', '/api/admin/fiche/valider', { champs: ['horaires', 'telephone'] });
  assert.equal(v.status, 200);
  assert.deepEqual(v.corps, { valides: ['horaires', 'telephone'], reste_a_verifier: true });

  // La mairie corrige le téléphone vérifié ; un nouveau préremplissage ne l’écrase pas.
  await enSuperAdmin(url, (c) => c.query(`UPDATE commune_fiche SET telephone = '01 00 00 00 99' WHERE commune_id = $1`, [A]));
  const p = await api('territoire', `/api/admin/territoire/communes/${A}/preremplir`, {});
  assert.equal(p.status, 200);
  assert.ok(!p.corps.prerempli.includes('telephone') && !p.corps.prerempli.includes('horaires'));
  assert.ok(p.corps.prerempli.includes('elus'), 'un champ encore à vérifier est rafraîchi');
  const { corps: f } = await api('A', '/api/admin/fiche');
  assert.equal(f.champs.telephone.valeur, '01 00 00 00 99');
  assert.equal(f.champs.telephone.etat, 'verifiee');

  const tout = Object.keys(f.champs).filter((k) => f.champs[k].etat === 'a_verifier');
  const fin = await api('A', '/api/admin/fiche/valider', { champs: tout });
  assert.equal(fin.corps.reste_a_verifier, false);
  assert.ok((await api('A', '/api/admin/fiche')).corps.verifiee_le);
});

test('cloisonnement : l’admin de B ne voit ni ne valide la fiche de A', opts, async () => {
  const { corps: fb } = await api('B', '/api/admin/fiche');
  assert.equal(fb.commune_id, B);
  assert.notEqual(fb.champs.adresse_mairie.valeur, null);
  const v = await api('B', '/api/admin/fiche/valider', { champs: ['elus'] });
  // B n’a pas d’élus préremplis (RNE en panne) : rien à valider, et A intact.
  assert.deepEqual(v.corps.valides, []);
  const { corps: fa } = await api('A', '/api/admin/fiche');
  assert.equal(fa.champs.elus.etat, 'verifiee');
  assert.equal((await api('A', `/api/admin/territoire/communes/${B}/fiche`)).status, 403);
});

test('journal : activation et préremplissage tracés comme interventions, avec l’état des sources', opts, async () => {
  const lignes = await enSuperAdmin(url, (c) => c.query(
    `SELECT action, intervention, detail FROM journal_admin WHERE commune_id = $1 AND action IN ('commune.activer', 'fiche.preremplir') ORDER BY le`, [B],
  ).then((r) => r.rows));
  const act = lignes.find((l) => l.action === 'commune.activer');
  assert.ok(act.intervention);
  assert.deepEqual(act.detail.sources.map((s) => s.etat), ['ok', 'indisponible', 'indisponible']);
  assert.ok(!JSON.stringify(act.detail).includes('01 00'), 'aucune donnée de la fiche dans le journal');
});
