// Agenda importé d’OpenAgenda (décision 0066). Sans réseau : l’API est simulée.
// Un même agenda sert deux communes : chacune n’importe que ses événements ;
// un doublon d’un événement déjà saisi n’entre pas ; une panne ne retire rien ;
// retiré de la source ⇒ retiré de l’agenda ; l’import iCal n’y touche pas ;
// un événement importé ne se modifie pas à la main ; sans clé, rien.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { urlBase } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';
import { importerOpenAgendas, importerAgendas } from '../../lib/taches.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T = uid(7601); const T2 = uid(7602);
const A = uid(7611); const B = uid(7612); const Z = uid(7614);
const U = uid(7691);
const AGENDA = '76010001';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T, commune_id: B },
};

// API simulée : deux pages ; `source` est l’agenda tel que la source le publie.
let source = null; let appels = [];
const demain = (h) => new Date(Date.now() + 24 * 3600_000 + h * 3600_000).toISOString();
const ev = (uid2, titre, lieu, h = 0, extra = {}) => ({ uid: uid2, title: titre, location: lieu, timings: [{ begin: demain(h), end: demain(h + 2) }], ...extra });
async function fetchAgenda(adresse) {
  appels.push(adresse);
  if (source === null) return { ok: false, status: 503 };
  const u = new URL(adresse);
  if (u.hostname !== 'api.openagenda.com') return { ok: false, status: 404 };
  const page = u.searchParams.getAll('after[]').length ? 1 : 0;
  const morceaux = [source.slice(0, 100), source.slice(100)];
  return { ok: true, status: 200, json: async () => ({ events: morceaux[page], after: page === 0 && source.length > 100 ? ['x', 1] : null }) };
}

let pool; let serveur; let port;
const app = (cle) => construireApp({
  pool, hotePlateforme: '127.0.0.1', sourcesFiche: sourcesHorsLigne, fetchAgenda, cleOpenAgenda: cle,
  authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
});

async function nettoyer(c) {
  for (const t of [T, T2]) {
    await c.query('DELETE FROM publication WHERE territoire_id = $1', [t]);
    await c.query('DELETE FROM commune_preference WHERE territoire_id = $1', [t]);
  }
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000761', 'CC OpenAgenda', true), ($2, '999000762', 'CC Ailleurs OA', true)
                   ON CONFLICT (id) DO NOTHING`, [T, T2]);
    await nettoyer(c);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $4, '99761', 'Saint-Agenda', 'oa-a', true, 'active'),
                     ($2, $4, '99762', 'Bourg-Agenda', 'oa-b', true, 'active'),
                     ($3, $5, '99764', 'Ailleurs-Agenda', 'oa-z', true, 'active')
                   ON CONFLICT (id) DO NOTHING`, [A, B, Z, T, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'oa-7691@essai.invalid', 'Admin OA') ON CONFLICT (id) DO NOTHING`, [U]);
  });
  pool = creerPool(url);
  serveur = app('cle-essai').listen(0);
  port = serveur.address().port;
});

after(async () => {
  if (opts.skip) return;
  serveur?.closeAllConnections();
  serveur?.close();
  await pool?.fermer();
  await enSuperAdmin(url, nettoyer);
});

function admin(qui, chemin, corps = null, methode = corps ? 'POST' : 'GET', p = port) {
  return new Promise((resolve, reject) => {
    const headers = { host: '127.0.0.1', 'x-essai': qui };
    if (corps !== null) headers['content-type'] = 'application/json';
    const req = request({ host: '127.0.0.1', port: p, path: chemin, method: methode, headers }, (res) => {
      const m = [];
      res.on('data', (x) => m.push(x));
      res.on('end', () => {
        const t = Buffer.concat(m).toString('utf8');
        resolve({ status: res.statusCode, corps: t.startsWith('{') ? JSON.parse(t) : t });
      });
    });
    req.on('error', reject);
    req.end(corps === null ? undefined : JSON.stringify(corps));
  });
}
const evenements = (commune) => enSuperAdmin(url, (c) => c.query(
  'SELECT titre, source_ical, lieu FROM publication WHERE commune_id = $1 AND type = \'evenement\' ORDER BY titre', [commune],
).then((r) => r.rows));

test('déclarer un agenda : identifiant ou adresse ; refusé sinon', opts, async () => {
  assert.equal((await admin('A', '/api/admin/preferences', { agenda_openagenda: 'office-de-tourisme' }, 'PUT')).status, 400);
  const r = await admin('A', '/api/admin/preferences', { agenda_openagenda: `https://openagenda.com/agendas/${AGENDA}/events.v2.ics` }, 'PUT');
  assert.equal(r.status, 200);
  assert.equal(r.corps.agenda_openagenda, AGENDA);
  assert.equal((await admin('B', '/api/admin/preferences', { agenda_openagenda: AGENDA }, 'PUT')).status, 200);
  assert.equal((await admin('A', '/api/admin/preferences')).corps.agenda_openagenda, AGENDA);
});

test('même agenda, deux communes : chacune ses événements ; pagination ; doublon d’une saisie écarté', opts, async () => {
  await enSuperAdmin(url, (c) => c.query(
    `INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, debut, statut, publie_le)
     VALUES ($1, $2, 'commune', 'evenement', 'Marché de Noël !', 'Saisi par la mairie', $3, 'publiee', now())`, [T, A, demain(1)],
  ));
  source = [
    ev(1, 'Marché de Noël', { insee: '99761', name: 'Place' }, 1),
    ev(2, 'Concert', { city: 'St Agenda' }),
    ev(3, 'Loto', { insee: '99762' }),
    ev(4, 'Sans lieu', null),
    ev(5, 'Chez les voisins', { insee: '99764' }),
    ...Array.from({ length: 100 }, (_, i) => ev(100 + i, `Ailleurs ${i}`, { insee: '45000' })),
    ev(999, 'Dernier de la page 2', { insee: '99761' }),
  ];
  const r = await admin('A', '/api/admin/agenda/openagenda/importer', {});
  assert.equal(r.status, 200, JSON.stringify(r.corps));
  assert.equal(r.corps.importes, 2);
  assert.equal(r.corps.doublons, 1);
  assert.match(r.corps.etat, /2 événement\(s\) importé\(s\), 103 situé\(s\) hors de la commune ou sans lieu, 1 déjà dans l’agenda/);
  assert.ok(appels.some((a) => a.includes('after%5B%5D=')), 'deuxième page lue');
  assert.ok(appels.every((a) => a.startsWith(`https://api.openagenda.com/v2/agendas/${AGENDA}/events?`)));
  assert.deepEqual((await evenements(A)).map((e) => e.titre), ['Concert', 'Dernier de la page 2', 'Marché de Noël !']);
  assert.deepEqual((await evenements(B)).map((e) => e.titre), [], 'B n’a rien importé');
  assert.equal((await admin('B', '/api/admin/agenda/openagenda/importer', {})).corps.importes, 1);
  assert.deepEqual((await evenements(B)).map((e) => e.titre), ['Loto']);
  assert.deepEqual(await evenements(Z), [], 'autre territoire : rien');
});

test('importé : lecture seule ; iCal ne le retire pas ; panne ne retire rien ; retiré de la source ⇒ retiré', opts, async () => {
  const { rows: [p] } = await enSuperAdmin(url, (c) => c.query(`SELECT id FROM publication WHERE commune_id = $1 AND source_ical LIKE 'openagenda:%' LIMIT 1`, [A]));
  assert.equal((await admin('A', `/api/admin/publications/${p.id}/archiver`, {})).status, 409);

  // Un import iCal de la même commune (agenda vide) n’efface pas OpenAgenda.
  await enSuperAdmin(url, (c) => c.query(`UPDATE commune_preference SET agenda_ical_url = 'https://ical.essai.invalid/a.ics' WHERE commune_id = $1`, [A]));
  await importerAgendas(pool, { fetch: async () => ({ ok: true, status: 200, text: async () => 'BEGIN:VCALENDAR\nEND:VCALENDAR' }) });
  await enSuperAdmin(url, (c) => c.query('UPDATE commune_preference SET agenda_ical_url = NULL WHERE commune_id = $1', [A]));
  assert.equal((await evenements(A)).length, 3);

  source = null;
  const panne = await admin('A', '/api/admin/agenda/openagenda/importer', {});
  assert.equal(panne.status, 502);
  assert.match(panne.corps.erreur, /indisponible : HTTP 503/);
  assert.equal((await evenements(A)).length, 3, 'panne : rien retiré');

  source = [ev(2, 'Concert', { city: 'Saint-Agenda' })];
  await importerOpenAgendas(pool, { fetch: fetchAgenda, cle: 'cle-essai', maintenant: new Date(Date.now() + 4 * 3600_000) });
  assert.deepEqual((await evenements(A)).map((e) => e.titre), ['Concert', 'Marché de Noël !']);
  // Tâche : pas de relecture moins de 3 heures après un import réussi.
  appels = [];
  await importerOpenAgendas(pool, { fetch: fetchAgenda, cle: 'cle-essai' });
  assert.deepEqual(appels, []);
});

test('sans clé de la plateforme : rien n’est lu, l’état le dit', opts, async () => {
  const sansCle = app(null).listen(0);
  try {
    appels = [];
    const r = await admin('A', '/api/admin/agenda/openagenda/importer', {}, 'POST', sansCle.address().port);
    assert.equal(r.status, 502);
    assert.match(r.corps.erreur, /clé OpenAgenda non configurée/);
    assert.deepEqual(appels, []);
  } finally {
    sansCle.closeAllConnections();
    sansCle.close();
  }
});
