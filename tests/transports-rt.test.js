// Info trafic (décision 0063) : lecture d’un flux GTFS-RT sans dépendance
// (protobuf), rapprochement avec les départs lus dans les horaires (trajet,
// jour de service, quai), propagation d’un retard, suppressions, alertes
// ciblées ; un flux illisible ou figé est une panne, jamais « à l’heure ».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { champs, instantParis, lireFlux, rapprocher, RtIllisible } from '../lib/gtfs-rt.js';
import { FluxIndisponible, lireFluxSource, periode } from '../lib/transports-rt.js';
import { extraire, lireArchive } from '../lib/gtfs.js';
import { archiveTrains } from './fixtures/gtfs.js';
import { alerte, flux, message, trajetMaj } from './fixtures/gtfs-rt.js';

const J = '2026-12-14';
const passage = (o = {}) => ({ trajet: 'TR1', service_le: J, quai: 'StopPoint:G1', sequence: 2, arret_id: 'StopArea:G1', route: 'K', jour: J, heure: '07:10', ...o });

test('protobuf : varint, entier négatif sur 10 octets, longueur préfixée', () => {
  const m = champs(message([[1, 300], [2, 'abc'], [3, -120]]));
  assert.equal(m.get(1)[0], 300n);
  assert.equal(m.get(2)[0].toString(), 'abc');
  assert.equal(Number(BigInt.asIntN(32, m.get(3)[0])), -120);
  assert.throws(() => champs(Buffer.from([0x0a, 0x05, 0x61])), RtIllisible, 'tronqué');
});

test('un flux sans en-tête (page d’erreur, autre format) est illisible', () => {
  assert.throws(() => lireFlux(Buffer.from('<html>Erreur 502</html>')), RtIllisible);
  assert.throws(() => lireFlux(Buffer.alloc(0)), RtIllisible);
  assert.throws(() => lireFlux(message([[2, [[1, 'x']]]])), /en-tête/);
});

test('les départs gardent trajet, jour de service, quai, ligne et rang', async () => {
  const r = await extraire(await lireArchive(archiveTrains(J)), { points: [{ latitude: 47.8, longitude: 1.7 }], rayonKm: 12, debut: J, jours: 2 });
  const d = r.departs.find((x) => x.arret === 'StopArea:G1' && x.jour === J);
  assert.deepEqual([d.trajet, d.service_le, d.quai, d.route, d.sequence], ['TR1', J, 'StopPoint:G1', 'K', 2]);
});

test('retard à l’arrêt, retard propagé depuis l’arrêt précédent, heure seule', () => {
  const lu = lireFlux(flux([['e1', trajetMaj({ trajet: 'TR1', jour: J, arrets: [{ seq: 1, quai: 'StopPoint:G2', retard: 300 }] })]]));
  assert.deepEqual(rapprocher(lu, [passage()]).passages, [{ trajet: 'TR1', service_le: J, quai: 'StopPoint:G1', retard_min: 5, etat: null }],
    'G1 n’est pas cité : le retard de G2 (rang précédent) s’y propage');
  const direct = lireFlux(flux([['e1', trajetMaj({ trajet: 'TR1', jour: J, arrets: [{ seq: 1, retard: 300 }, { quai: 'StopPoint:G1', retard: -60 }] })]]));
  assert.equal(rapprocher(direct, [passage()]).passages[0].retard_min, -1, 'le retard de l’arrêt lui-même l’emporte');
  const heure = lireFlux(flux([['e1', trajetMaj({ trajet: 'TR1', jour: J, arrets: [{ quai: 'StopPoint:G1', heure: instantParis(J, '07:22') }] })]]));
  assert.equal(rapprocher(heure, [passage()]).passages[0].retard_min, 12, 'retard calculé sur l’heure de Paris');
});

test('suppression du trajet, arrêt sauté, jour de service différent, trajet absent', () => {
  const lu = lireFlux(flux([
    ['a', trajetMaj({ trajet: 'TR1', jour: J, supprime: true })],
    ['b', trajetMaj({ trajet: 'TR2', jour: J, arrets: [{ quai: 'StopPoint:G1', saute: true }] })],
    ['c', trajetMaj({ trajet: 'TR3', jour: '2026-12-15', retard: 600 })],
  ]));
  const r = rapprocher(lu, [passage(), passage({ trajet: 'TR2' }), passage({ trajet: 'TR3' }), passage({ trajet: 'TR4' })]);
  assert.deepEqual(r.passages.map((p) => [p.trajet, p.etat]), [['TR1', 'supprime'], ['TR2', 'saute']],
    'TR3 roule un autre jour ; TR4 absent du flux : aucune information (pas « à l’heure »)');
  assert.equal(r.rapproches, 2);
});

test('alertes : gardées si elles touchent une ligne, un arrêt ou un trajet de nos horaires', () => {
  const lu = lireFlux(flux([
    ['x1', alerte({ entete: 'Travaux entre G2 et G1', description: 'Cars de substitution.', route: 'K', url: 'https://essai.invalid/travaux' })],
    ['x2', alerte({ entete: 'Ascenseur en panne', quai: 'StopPoint:G1', effet: 11 })],
    ['x3', alerte({ entete: 'Grève ailleurs', route: 'AUTRE' })],
    ['x4', alerte({ entete: 'Train TR1 supprimé', trajet: 'TR1', url: 'http://non-sur.invalid' })],
  ]));
  const r = rapprocher(lu, [passage()]);
  assert.deepEqual(r.alertes.map((a) => [a.id, a.entete, a.routes, a.arrets, a.trajets]), [
    ['x1', 'Travaux entre G2 et G1', ['K'], [], []],
    ['x2', 'Ascenseur en panne', [], ['StopArea:G1'], []],
    ['x4', 'Train TR1 supprimé', [], [], ['TR1']],
  ]);
  assert.equal(r.alertes[0].url, 'https://essai.invalid/travaux');
  assert.equal(r.alertes[1].effet, 'accessibilité');
  assert.equal(r.alertes[2].url, null, 'un lien non https n’est pas gardé');
});

test('alertes : le HTML des flux devient du texte, un paragraphe par ligne', () => {
  const lire = (a) => { const { entete, description } = lireFlux(flux([['x', alerte({ quai: 'Q', ...a })]])).alertes[0]; return [entete, description]; };
  assert.deepEqual(lire({ entete: 'Gare :modification des conditions de vente', description: '<p>Gare</p><p>Guichets fermés toute la journée.&nbsp;Vente aux bornes.</p>' }),
    ['Gare : modification des conditions de vente', 'Gare\nGuichets fermés toute la journée. Vente aux bornes.']);
  assert.deepEqual(lire({ entete: '&lt;b&gt;Travaux&lt;/b&gt;', description: 'Retard < 5 min<br/>Voir <a href="https://essai.invalid">le site</a> à 10:30' }),
    ['Travaux', 'Retard < 5 min\nVoir le site à 10:30']);
  assert.deepEqual(lire({ entete: 'Titre', description: '<p> </p>' }), ['Titre', null]);
});

test('période d’une alerte : en cours, sinon la prochaine ; toutes passées = plus d’actualité', () => {
  const m = new Date('2026-12-14T10:00:00Z');
  assert.deepEqual(periode([], m), { debut: null, fin: null });
  assert.equal(periode([{ debut: '2026-12-14T08:00:00.000Z', fin: '2026-12-14T12:00:00.000Z' }], m).fin, '2026-12-14T12:00:00.000Z');
  assert.equal(periode([{ debut: '2026-12-20T08:00:00.000Z', fin: null }, { debut: '2026-12-16T08:00:00.000Z', fin: null }], m).debut, '2026-12-16T08:00:00.000Z');
  assert.equal(periode([{ debut: '2026-12-01T08:00:00.000Z', fin: '2026-12-02T08:00:00.000Z' }], m), null);
});

test('un flux figé ou en erreur est une panne', async () => {
  const reponse = (buf, status = 200) => async () => ({ ok: status === 200, status, headers: new Headers(), arrayBuffer: async () => buf });
  const vieux = flux([], { horodatage: Math.floor(Date.now() / 1000) - 3600 });
  await assert.rejects(lireFluxSource({ url: 'https://essai.invalid/rt' }, [], { fetch: reponse(vieux) }), (e) => e instanceof FluxIndisponible && /figé/.test(e.message));
  await assert.rejects(lireFluxSource({ url: 'https://essai.invalid/rt' }, [], { fetch: reponse(Buffer.from('x'), 503) }), /HTTP 503/);
  await assert.rejects(lireFluxSource({ url: 'https://essai.invalid/rt' }, [], { fetch: reponse(Buffer.from('<html>')) }), FluxIndisponible);
  const ok = await lireFluxSource({ url: 'https://essai.invalid/rt' }, [passage()], { fetch: reponse(flux([['a', trajetMaj({ trajet: 'TR1', jour: J, retard: 120 })]])) });
  assert.equal(ok.passages[0].retard_min, 2, 'retard du trajet entier, faute de détail par arrêt');
});
