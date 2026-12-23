// Actualités, agenda, notifications (T13, BF-10, BF-06). Sans réseau : service
// push et agenda iCal simulés.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { request } from 'node:http';
import { urlBase, poserContexte, essai } from './aide.js';
import { enSuperAdmin, uid } from './aide-seed.js';
import { construireApp } from '../../app.js';
import { creerPool } from '../../db/contexte.js';
import { publierProgrammees, importerAgendas } from '../../lib/taches.js';
import { sourcesHorsLigne } from '../fixtures/sources-fiche.js';

const url = urlBase('DATABASE_URL');
const opts = { skip: url ? false : 'DATABASE_URL absente' };

const T1 = uid(9701); const T2 = uid(9702);
const A = uid(9711); const B = uid(9712); const C = uid(9713);
const U = uid(9741);
const HOTE = 'publications.essai.invalid';
const ADMINS = {
  A: { utilisateur_id: U, role: 'admin_commune', territoire_id: T1, commune_id: A },
  B: { utilisateur_id: U, role: 'admin_commune', territoire_id: T1, commune_id: B },
  T: { utilisateur_id: U, role: 'admin_territoire', territoire_id: T1, commune_id: null },
};

// Service push simulé : enregistre les envois ; un endpoint « expire » répond 410.
const envois = [];
let refuser = false; // le service push refuse tout (clé VAPID rejetée…)
const envoyerPush = async (a, charge) => {
  if (refuser) throw Object.assign(new Error('Received unexpected response code'), { statusCode: 403, body: 'BadJwtToken' });
  if (a.endpoint.includes('expire')) throw Object.assign(new Error('Gone'), { statusCode: 410 });
  envois.push({ endpoint: a.endpoint, id: charge.id });
};
let ical = null;
const fetchAgenda = async () => (ical === null ? { ok: false, status: 503 } : { ok: true, status: 200, text: async () => ical });

let pool; let serveur; let port;

async function nettoyer(c) {
  await c.query('DELETE FROM publication WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM push_abonnement WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM statistique_jour WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM commune_preference WHERE territoire_id = ANY($1)', [[T1, T2]]);
  await c.query('DELETE FROM domaine WHERE territoire_id = ANY($1)', [[T1, T2]]);
}

before(async () => {
  if (opts.skip) return;
  await enSuperAdmin(url, async (c) => {
    await nettoyer(c);
    await c.query(`INSERT INTO territoire (id, siren, nom, fictif) VALUES ($1, '999000971', 'Territoire fictif des publications', true),
                     ($2, '999000972', 'Autre territoire', true) ON CONFLICT (id) DO NOTHING`, [T1, T2]);
    await c.query(`INSERT INTO commune (id, territoire_id, code_insee, nom, slug, fictive, statut) VALUES
                     ($1, $4, '99971', 'Pub A', 'pub-a', true, 'active'), ($2, $4, '99972', 'Pub B', 'pub-b', true, 'active'),
                     ($3, $5, '99973', 'Pub C', 'pub-c', true, 'active') ON CONFLICT (id) DO NOTHING`, [A, B, C, T1, T2]);
    await c.query(`INSERT INTO utilisateur (id, email, nom) VALUES ($1, 'publications-9741@essai.invalid', 'Admin publications') ON CONFLICT (id) DO NOTHING`, [U]);
    await c.query(`INSERT INTO domaine (hote, chemin, territoire_id, commune_id, type) VALUES
                     ($1, '/pub-a/', $2, $3, 'provisoire'), ($1, '/pub-b/', $2, $4, 'provisoire'), ($1, '/pub-c/', $5, $6, 'provisoire')`,
    [HOTE, T1, A, B, T2, C]);
  });
  pool = creerPool(url);
  serveur = construireApp({
    pool, hotePlateforme: '127.0.0.1', envoyerPush, fetchAgenda, clePush: 'cle-publique-essai',
    authentifier: async (req) => ADMINS[req.get('x-essai')] ?? null,
    sourcesFiche: sourcesHorsLigne, envoyerMail: async () => {},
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

function http(hote, chemin, { methode = 'GET', corps = null, qui = null } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { host: hote };
    if (corps !== null) headers['content-type'] = 'application/json';
    if (qui) headers['x-essai'] = qui;
    const req = request({ host: '127.0.0.1', port, path: chemin, method: methode, headers }, (res) => {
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
const admin = (qui, chemin, corps = null, methode = corps ? 'POST' : 'GET') => http('127.0.0.1', chemin, { methode, corps, qui });
const habitant = (commune, chemin, corps = null) => http(HOTE, `/pub-${commune}/${chemin}`, { methode: corps ? 'POST' : 'GET', corps });
const ids = (r) => r.corps.publications.map((p) => p.id);

test('publier, voir chez soi seulement ; brouillon et programmée invisibles', opts, async () => {
  const p = await admin('A', '/api/admin/publications', { titre: 'Travaux rue de l’Église', corps: 'Du 3 au 7.' });
  assert.equal(p.status, 201);
  assert.equal(p.corps.statut, 'publiee');
  const brouillon = await admin('A', '/api/admin/publications', { titre: 'Brouillon', corps: 'X', brouillon: true });
  const futur = new Date(Date.now() + 3600_000).toISOString();
  const prog = await admin('A', '/api/admin/publications', { titre: 'Programmée', corps: 'X', publie_le: futur });
  assert.equal(prog.corps.statut, 'programmee');

  const a = await habitant('a', 'api/publications');
  assert.ok(ids(a).includes(p.corps.id));
  assert.ok(!ids(a).includes(brouillon.corps.id) && !ids(a).includes(prog.corps.id));
  assert.ok(!ids(await habitant('b', 'api/publications')).includes(p.corps.id), 'B, même territoire');
  assert.ok(!ids(await habitant('c', 'api/publications')).includes(p.corps.id), 'C, autre territoire');
  assert.equal((await admin('A', '/api/admin/publications', { titre: '', corps: 'X' })).status, 400);
  assert.equal((await admin('A', '/api/admin/publications', { type: 'evenement', titre: 'Sans date', corps: 'X' })).status, 400);
});

test('archiver : retirée du fil ; une publication de B reste hors d’atteinte de A', opts, async () => {
  const p = await admin('A', '/api/admin/publications', { titre: 'À archiver', corps: 'X' });
  assert.equal((await admin('A', `/api/admin/publications/${p.corps.id}/archiver`, {})).status, 200);
  assert.ok(!ids(await habitant('a', 'api/publications')).includes(p.corps.id));
  const pb = await admin('B', '/api/admin/publications', { titre: 'De B', corps: 'X' });
  assert.equal((await admin('A', `/api/admin/publications/${pb.corps.id}/archiver`, {})).status, 404);
});

test('abonnements : séparés, validés, et rattachés à une seule commune', opts, async () => {
  const sub = (endpoint, ma, mon) => ({ endpoint, keys: { p256dh: 'BCle', auth: 'auth' }, ma_commune: ma, mon_territoire: mon });
  assert.equal((await habitant('a', 'api/push/abonnement', sub('https://push.essai.invalid/a-commune', true, false))).status, 200);
  assert.equal((await habitant('a', 'api/push/abonnement', sub('https://push.essai.invalid/a-territoire', false, true))).status, 200);
  assert.equal((await habitant('a', 'api/push/abonnement', sub('https://push.essai.invalid/a-expire', true, true))).status, 200);
  assert.equal((await habitant('b', 'api/push/abonnement', sub('https://push.essai.invalid/b-tout', true, true))).status, 200);
  assert.equal((await habitant('c', 'api/push/abonnement', sub('https://push.essai.invalid/c-tout', true, true))).status, 200);
  assert.equal((await habitant('b', 'api/push/abonnement', sub('https://push.essai.invalid/a-commune', true, true))).status, 409, 'endpoint de A');
  assert.equal((await habitant('a', 'api/push/abonnement', sub('http://non-https.invalid/x', true, true))).status, 400);
  assert.equal((await habitant('a', 'api/push/abonnement', { endpoint: 'https://push.essai.invalid/x' })).status, 400);
  assert.equal((await habitant('a', 'api/push/cle')).corps.cle, 'cle-publique-essai');
});

test('notification de A : abonnés « Ma commune » de A seulement ; 410 ⇒ echec_le, sans suppression', opts, async () => {
  envois.length = 0;
  const p = await admin('A', '/api/admin/publications', { titre: 'Alerte voirie', corps: 'X', notifier: true });
  assert.deepEqual(p.corps.notification, { abonnes: 2, envoyes: 1, expires: 1, erreurs: 0 });
  assert.deepEqual(envois.map((e) => e.endpoint), ['https://push.essai.invalid/a-commune']);
  const expire = await enSuperAdmin(url, (c) => c.query(`SELECT echec_le FROM push_abonnement WHERE endpoint LIKE '%a-expire'`).then((r) => r.rows));
  assert.equal(expire.length, 1, 'abonnement conservé');
  assert.ok(expire[0].echec_le);
  // Le navigateur se réabonne : l’abonnement repart.
  await habitant('a', 'api/push/abonnement', { endpoint: 'https://push.essai.invalid/a-expire', keys: { p256dh: 'BCle', auth: 'auth' }, ma_commune: true, mon_territoire: true });
  const re = await enSuperAdmin(url, (c) => c.query(`SELECT echec_le FROM push_abonnement WHERE endpoint LIKE '%a-expire'`).then((r) => r.rows[0]));
  assert.equal(re.echec_le, null);
});

// Un refus du service push n’est pas « aucun abonné » : la console doit le dire,
// avec la raison (signalé en recette, 19 décembre 2026).
test('service push qui refuse : abonnés comptés, refus et raison rendus', opts, async () => {
  refuser = true;
  try {
    const p = await admin('A', '/api/admin/publications', { titre: 'Refus', corps: 'X', notifier: true });
    assert.equal(p.corps.notification.envoyes, 0);
    assert.ok(p.corps.notification.abonnes >= 1);
    assert.equal(p.corps.notification.erreurs, p.corps.notification.abonnes);
    assert.equal(p.corps.notification.raison, 'HTTP 403 BadJwtToken');
  } finally { refuser = false; }
});

test('canal du territoire : onglet distinct, ciblage, relais, abonnés « Mon territoire »', opts, async () => {
  envois.length = 0;
  const r = await admin('T', '/api/admin/territoire/publications', { titre: 'Pour A', corps: 'X', communes: [A], notifier: true });
  assert.equal(r.status, 201);
  const id = r.corps.id;
  // Onglet du territoire de A : présente, à son nom ; « Ma commune » : absente.
  const ta = await habitant('a', 'api/publications?onglet=territoire');
  assert.equal(ta.corps.territoire, 'Territoire fictif des publications');
  assert.ok(ids(ta).includes(id));
  assert.ok(!ids(await habitant('a', 'api/publications')).includes(id));
  assert.ok(!ids(await habitant('b', 'api/publications?onglet=territoire')).includes(id), 'B non ciblée');
  // Abonnés « Mon territoire » des communes ciblées seulement (a-expire puis 410 : réabonné, il reçoit).
  assert.deepEqual(envois.map((e) => e.endpoint).sort(), ['https://push.essai.invalid/a-territoire']);
  assert.equal(r.corps.notification.expires, 1);

  // Relais par A : la publication entre dans « Ma commune » de A, par un lien.
  assert.equal((await admin('A', '/api/admin/relais', { publication: id })).status, 200);
  const ca = await habitant('a', 'api/publications');
  assert.equal(ca.corps.publications.find((p) => p.id === id)?.relaye, true);
  assert.equal((await admin('A', '/api/admin/relais', { publication: id, relayer: false })).status, 200);
  assert.ok(!ids(await habitant('a', 'api/publications')).includes(id));

  envois.length = 0;
  await admin('T', '/api/admin/territoire/publications', { titre: 'Pour tous', corps: 'X', notifier: true });
  assert.deepEqual(envois.map((e) => e.endpoint).sort(), ['https://push.essai.invalid/a-territoire', 'https://push.essai.invalid/b-tout']);
});

test('bandeau du territoire : suit le choix de la mairie', opts, async () => {
  const avant = await habitant('a', 'api/accueil');
  assert.ok(Array.isArray(avant.corps.bandeau) && avant.corps.bandeau.length >= 1);
  assert.equal((await admin('A', '/api/admin/preferences', { bandeau_territoire: false }, 'PUT')).status, 200);
  assert.equal((await habitant('a', 'api/accueil')).corps.bandeau, null);
  assert.ok(Array.isArray((await habitant('b', 'api/accueil')).corps.bandeau), 'B garde son choix');
  assert.equal((await admin('A', '/api/admin/preferences', { bandeau_territoire: 'non' }, 'PUT')).status, 400);
});

test('programmée : publiée et notifiée une seule fois à l’échéance', opts, async () => {
  const futur = new Date(Date.now() + 3600_000).toISOString();
  const p = await admin('A', '/api/admin/publications', { titre: 'Plus tard', corps: 'X', publie_le: futur, notifier: true });
  await enSuperAdmin(url, (c) => c.query(`UPDATE publication SET publie_le = now() - interval '1 minute' WHERE id = $1`, [p.corps.id]));
  envois.length = 0;
  const r = await publierProgrammees(pool, envoyerPush);
  assert.ok(r.publiees >= 1);
  assert.ok(ids(await habitant('a', 'api/publications')).includes(p.corps.id));
  // a-expire a de nouveau répondu 410 (test précédent) : en échec, il n’est plus sollicité.
  assert.deepEqual(envois.filter((e) => e.id === p.corps.id).map((e) => e.endpoint), ['https://push.essai.invalid/a-commune']);
  envois.length = 0;
  assert.equal((await publierProgrammees(pool, envoyerPush)).publiees, 0);
  assert.equal(envois.length, 0);
});

const ICS = (evenements) => ['BEGIN:VCALENDAR', 'VERSION:2.0',
  ...evenements.flatMap(([uid, titre]) => ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTART;TZID=Europe/Paris:20991210T190000', `SUMMARY:${titre}`, 'END:VEVENT']),
  'END:VCALENDAR'].join('\r\n');

test('agenda iCal : importé, visible, non modifiable ; une panne ne retire rien', opts, async () => {
  assert.equal((await admin('A', '/api/admin/preferences', { agenda_ical_url: 'http://non-https.invalid' }, 'PUT')).status, 400);
  assert.equal((await admin('A', '/api/admin/preferences', { agenda_ical_url: 'https://agenda.essai.invalid/a.ics' }, 'PUT')).status, 200);
  ical = ICS([['un@essai.invalid', 'Marché de Noël'], ['deux@essai.invalid', 'Concert']]);
  const imp = await admin('A', '/api/admin/agenda/importer', {});
  assert.equal(imp.status, 200);
  assert.equal(imp.corps.importes, 2);
  const ag = await habitant('a', 'api/agenda');
  const marche = ag.corps.evenements.find((e) => e.titre === 'Marché de Noël');
  assert.ok(marche?.importe);
  assert.equal(new Date(marche.debut).toISOString(), '2099-12-10T18:00:00.000Z');
  assert.ok(!(await habitant('b', 'api/agenda')).corps.evenements.some((e) => e.titre === 'Marché de Noël'));

  // Non modifiable : ni par la route, ni en base.
  assert.equal((await admin('A', `/api/admin/publications/${marche.id}/archiver`, {})).status, 409);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query('BEGIN');
    await poserContexte(c, { role: 'admin_commune', territoire: T1, commune: A, utilisateur: U });
    for (const sql of [`UPDATE publication SET titre = 'X' WHERE id = '${marche.id}'`, `DELETE FROM publication WHERE id = '${marche.id}'`,
      `INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, source_ical) VALUES ('${T1}', '${A}', 'commune', 'evenement', 'X', 'X', 'faux')`]) {
      await essai(c, () => c.query(sql).then(() => assert.fail(sql), (e) => assert.equal(e.code, '42501', sql)));
    }
  } finally {
    await c.query('ROLLBACK').catch(() => {});
    await c.end();
  }

  // Source en panne : rien n’est retiré, l’état nomme la panne.
  ical = null;
  const [r] = (await importerAgendas(pool, { fetch: fetchAgenda })).filter((x) => x.commune_id === A);
  assert.equal(r.ok, false);
  assert.match(r.etat, /indisponible : HTTP 503/);
  assert.equal((await habitant('a', 'api/agenda')).corps.evenements.filter((e) => e.importe).length, 2);

  // Un événement retiré de la source est retiré de l’agenda ; un modifié est mis à jour.
  ical = ICS([['deux@essai.invalid', 'Concert de Noël']]);
  await importerAgendas(pool, { fetch: fetchAgenda });
  const titres = (await habitant('a', 'api/agenda')).corps.evenements.filter((e) => e.importe).map((e) => e.titre);
  assert.deepEqual(titres, ['Concert de Noël']);
});

test('« J’aime » : +1 / −1 sans descendre sous 0 ; ni brouillon, ni autre territoire', opts, async () => {
  const p = await admin('A', '/api/admin/publications', { titre: 'À aimer', corps: 'X' });
  const aimer = (commune, id, aime) => habitant(commune, `api/publications/${id}/jaime`, { aime });
  assert.deepEqual((await aimer('a', p.corps.id, true)).corps, { jaime: 1 });
  assert.deepEqual((await aimer('b', p.corps.id, true)).corps, { jaime: 2 }, 'même territoire : aimable depuis B');
  assert.deepEqual((await aimer('a', p.corps.id, false)).corps, { jaime: 1 });
  await aimer('a', p.corps.id, false);
  assert.deepEqual((await aimer('a', p.corps.id, false)).corps, { jaime: 0 }, 'jamais sous 0');
  assert.equal((await aimer('c', p.corps.id, true)).status, 404, 'autre territoire');
  const brouillon = await admin('A', '/api/admin/publications', { titre: 'Brouillon aimé', corps: 'X', brouillon: true });
  assert.equal((await aimer('a', brouillon.corps.id, true)).status, 404);
  assert.equal((await habitant('a', `api/publications/${p.corps.id}/jaime`, { aime: 'oui' })).status, 400);
  await aimer('a', p.corps.id, true);
  assert.equal((await habitant('a', 'api/publications')).corps.publications.find((x) => x.id === p.corps.id).jaime, 1);
});

test('« Ajouter aussi à l’agenda » : décoché par défaut, daté, dans l’agenda et dans celui du territoire', opts, async () => {
  const debut = new Date(Date.now() + 2 * 86400_000).toISOString();
  const simple = await admin('A', '/api/admin/publications', { titre: 'Actu simple', corps: 'X', debut });
  const datee = await admin('A', '/api/admin/publications', { titre: 'Actu à l’agenda', corps: 'X', debut, agenda: true });
  assert.equal(datee.status, 201);
  assert.equal((await admin('A', '/api/admin/publications', { titre: 'Sans date', corps: 'X', agenda: true })).status, 400);
  const agenda = (await habitant('a', 'api/agenda')).corps.evenements.map((e) => e.id);
  assert.ok(agenda.includes(datee.corps.id) && !agenda.includes(simple.corps.id));
  assert.ok(ids(await habitant('a', 'api/publications')).includes(datee.corps.id), 'reste une actualité');
  const t = await admin('T', '/api/admin/territoire/publications', { titre: 'Actu interco à l’agenda', corps: 'X', debut, lieu: 'Salle', agenda: true });
  assert.equal(t.status, 201);
  assert.equal((await admin('T', '/api/admin/territoire/publications', { titre: 'Interco sans date', corps: 'X', agenda: true })).status, 400);
  const territoire = (await habitant('b', 'api/agenda/territoire')).corps.evenements.map((e) => e.id);
  assert.ok(territoire.includes(datee.corps.id) && territoire.includes(t.corps.id) && !territoire.includes(simple.corps.id));
});

test('vue générale : l’intercommunalité voit ses communes et leurs abonnés, jamais ceux d’un autre territoire', opts, async () => {
  const avant = (await admin('T', '/api/admin/territoire/tableau')).corps;
  const avantA = avant.communes.find((x) => x.nom === 'Pub A');
  await enSuperAdmin(url, async (c) => {
    await c.query(`INSERT INTO push_abonnement (territoire_id, commune_id, endpoint, cle_p256dh, cle_auth, ma_commune, mon_territoire) VALUES
                     ($1, $2, 'https://push.essai.invalid/vg-a1', 'p', 'a', true, true), ($1, $2, 'https://push.essai.invalid/vg-a2', 'p', 'a', false, true),
                     ($3, $4, 'https://push.essai.invalid/vg-c1', 'p', 'a', true, true)`, [T1, A, T2, C]);
    await c.query(`INSERT INTO statistique_jour (territoire_id, commune_id, jour, cle, valeur)
                   VALUES ($1, $2, (now() AT TIME ZONE 'Europe/Paris')::date, 'visite', 5) ON CONFLICT DO NOTHING`, [T1, A]);
  });
  const r = await admin('T', '/api/admin/territoire/tableau');
  assert.equal(r.status, 200);
  const noms = r.corps.communes.map((x) => x.nom);
  assert.ok(noms.includes('Pub A') && noms.includes('Pub B') && !noms.includes('Pub C'), 'ses communes seulement');
  const a = r.corps.communes.find((x) => x.nom === 'Pub A');
  assert.equal(a.abonnes - avantA.abonnes, 1);
  assert.equal(a.abonnes_territoire - avantA.abonnes_territoire, 2);
  assert.ok(a.visites >= 5);
  assert.equal(r.corps.jours.length, 30);
  assert.equal(r.corps.totaux.abonnes_territoire - avant.totaux.abonnes_territoire, 2, 'rien de C');
  assert.equal((await admin('A', '/api/admin/territoire/tableau')).status, 403, 'pas pour une mairie');
  assert.equal((await admin('T', '/api/admin/plateforme/tableau')).status, 403, 'pas la plateforme');
  // Une mairie, directement en base, ne lit pas les abonnés par commune.
  const n = await enSuperAdmin(url, async (c) => {
    await poserContexte(c, { role: 'admin_commune', territoire: T1, commune: A });
    return (await c.query('SELECT count(*)::int AS n FROM app.abonnes_par_commune()')).rows[0].n;
  });
  assert.equal(n, 0);
});

// Page publique d’une actualité (décision 0086) : lue par le robot de Facebook.
test('page publique : balises de partage, texte échappé, cloisonnée', opts, async () => {
  const piege = await admin('A', '/api/admin/publications', { titre: 'Fête "du" <b>pain</b> $& {{base}}', corps: `Ligne 1\n${'é'.repeat(300)}<script>alert(1)</script>` });
  const page = await habitant('a', `actualite/${piege.corps.id}`);
  assert.equal(page.status, 200);
  assert.ok(page.corps.includes('<meta property="og:title" content="Fête &quot;du&quot; &lt;b&gt;pain&lt;/b&gt; $&amp; {{base}}">'));
  assert.ok(page.corps.includes(`<meta property="og:url" content="http://${HOTE}/pub-a/actualite/${piege.corps.id}">`));
  assert.ok(page.corps.includes(`<meta property="og:image" content="http://${HOTE}/pub-a/icone.png">`), 'sans photo : icône de la commune, adresse absolue');
  assert.ok(!page.corps.includes('<script>alert'));
  const description = /og:description" content="([^"]*)"/.exec(page.corps)[1];
  assert.equal([...description].length, 200);
  assert.ok(description.endsWith('…'));

  // Autre commune, autre territoire, brouillon, programmée, archivée, identifiant illisible : 404, sans le titre.
  const brouillon = await admin('A', '/api/admin/publications', { titre: 'Secret brouillon', corps: 'X', brouillon: true });
  const prog = await admin('A', '/api/admin/publications', { titre: 'Secret programmée', corps: 'X', publie_le: new Date(Date.now() + 3600_000).toISOString() });
  const archivee = await admin('A', '/api/admin/publications', { titre: 'Secret archivée', corps: 'X' });
  await admin('A', `/api/admin/publications/${archivee.corps.id}/archiver`, {});
  for (const [commune, id] of [['b', piege.corps.id], ['c', piege.corps.id], ['a', brouillon.corps.id], ['a', prog.corps.id], ['a', archivee.corps.id], ['a', 'xyz']]) {
    const r = await habitant(commune, `actualite/${id}`);
    assert.equal(r.status, 404, `${commune} ${id}`);
    assert.ok(r.corps.includes('n’est plus en ligne') && !r.corps.includes('Secret') && !r.corps.includes('pain'));
  }
});
