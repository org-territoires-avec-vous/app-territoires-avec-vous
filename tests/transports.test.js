// Bus et trains (T30, décision 0062) : lecture d’une archive GTFS sans
// dépendance, arrêts réduits au rayon des mairies, départs datés en jours de
// Paris (horaires au-delà de 24:00, exceptions du calendrier), ni terminus ni
// descente seule, destination lisible ; toute anomalie est une panne.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ajouterJours, decouper, destination, entreesZip, extraire, GtfsIllisible, lireArchive } from '../lib/gtfs.js';
import { lireSource, SourceIndisponible } from '../lib/transports.js';
import { archiveCars, archiveTrains, zip } from './fixtures/gtfs.js';

const J = '2026-12-14';
const DEMAIN = ajouterJours(J, 1);
const POINTS = [{ latitude: 47.8, longitude: 1.7 }];
const lireCars = async (opts = {}) => extraire(await lireArchive(archiveCars(J)), { points: POINTS, rayonKm: 12, debut: J, jours: 14, ...opts });
const departs = (r, arret, jour) => r.departs.filter((d) => d.arret === arret && d.jour === jour).map((d) => `${d.heure} ${d.ligne} → ${d.destination}`).sort();

test('CSV : guillemets, virgules et guillemets doublés', () => {
  assert.deepEqual(decouper('a,"b, c","d ""e""",'), ['a', 'b, c', 'd "e"', '']);
});

test('archive : un zip lisible sans dépendance ; tout le reste est une panne', async () => {
  assert.ok(entreesZip(archiveCars(J)).has('stop_times.txt'));
  assert.throws(() => entreesZip(Buffer.from('<html>erreur</html>')), GtfsIllisible);
  await assert.rejects(lireArchive(zip({ 'stops.txt': 'stop_id\n' })), /routes\.txt absent/);
  await assert.rejects(lireArchive(zip({ 'stops.txt': 'a', 'routes.txt': 'a', 'trips.txt': 'a', 'stop_times.txt': 'a' })), /aucun calendrier/);
});

test('arrêts : regroupés par zone, dans le rayon des mairies seulement', async () => {
  const r = await lireCars();
  assert.deepEqual(r.arrets.map((a) => [a.id, a.nom, a.train]).sort(), [
    ['R:SP:1', 'Mairie', false], ['R:SP:2', 'Le Hameau', false], ['R:SP:3', 'La Croix, carrefour', false],
  ], 'ni « Bout du monde » (50 km), ni un quai à part');
  assert.equal(r.couvre_jusqu, ajouterJours(J, 60));
});

test('départs : ni terminus, ni descente seule ; 24:10 est le lendemain ; exceptions du calendrier', async () => {
  const r = await lireCars();
  assert.deepEqual(departs(r, 'R:SP:1', J), ['00:10 8 → Ville A', '06:44 8 → Ville A'],
    '00:10 = le service de nuit de la veille ; 18:08 (terminus) absent ; flèche de la girouette retirée');
  assert.deepEqual(departs(r, 'R:SP:1', DEMAIN), ['00:10 8 → Ville A', '09:26 8 → Ville A'],
    'demain : le service habituel ne roule pas (exception), le service « demain seul » oui');
  assert.deepEqual(departs(r, 'R:SP:1', ajouterJours(J, 2)), ['06:44 8 → Ville A'], 'pas de nuit après un jour sans service');
  assert.deepEqual(departs(r, 'R:SP:3', J), ['06:50 8 → Ville A'], 'la descente seule de 18:00 n’est pas un départ');
  assert.equal(r.departs.find((d) => d.arret === 'R:SP:1').couleur, '1d4ed8');
  assert.ok(r.departs.every((d) => d.jour >= J && d.jour <= ajouterJours(J, 13)));
});

test('trains : destination = dernier arrêt quand la girouette n’est qu’un numéro', async () => {
  const r = await extraire(await lireArchive(archiveTrains(J)), { points: POINTS, rayonKm: 12, debut: J, jours: 7 });
  assert.deepEqual(r.arrets.map((a) => a.nom).sort(), ['Gare deux', 'Gare fictive', 'Gare trois']);
  assert.ok(r.arrets.every((a) => a.train));
  assert.deepEqual(departs(r, 'StopArea:G1', J), ['07:10 K16 → Grande Ville']);
  assert.equal(destination('860201', 'Orléans'), 'Orléans');
  assert.equal(destination('ORLEANS - Gare routière ->', 'X'), 'ORLEANS - Gare routière');
  assert.equal(destination('', ''), null);
});

test('source : téléchargement en échec, archive illisible ou horaires périmés = panne nommée', async () => {
  const src = { id: 'essai', url: 'https://essai.invalid/gtfs.zip' };
  const repondre = (buf, status = 200) => async () => ({ ok: status < 400, status, headers: new Headers(), arrayBuffer: async () => buf });
  await assert.rejects(lireSource(src, POINTS, { fetch: repondre(Buffer.alloc(0), 503), aujourdhui: J }), (e) => e instanceof SourceIndisponible && /HTTP 503/.test(e.message));
  await assert.rejects(lireSource(src, POINTS, { fetch: async () => { throw new Error('ECONNRESET'); }, aujourdhui: J }), SourceIndisponible);
  await assert.rejects(lireSource(src, POINTS, { fetch: repondre(Buffer.from('<html><body>Page d’erreur du serveur</body></html>')), aujourdhui: J }), /illisible/);
  await assert.rejects(lireSource(src, POINTS, { fetch: repondre(archiveCars(J, { couvreJusqu: ajouterJours(J, -1) })), aujourdhui: J }), /horaires périmés/);
  const ok = await lireSource(src, POINTS, { fetch: repondre(archiveCars(J)), aujourdhui: J });
  assert.equal(ok.arrets.length, 3);
});
