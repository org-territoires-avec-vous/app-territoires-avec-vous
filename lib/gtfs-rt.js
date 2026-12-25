// Info trafic (décision 0063) : lecture d’un flux GTFS-RT (retards,
// suppressions, alertes) SANS dépendance. Le format est du protobuf ; on n’en
// lit que les champs utiles, par leur numéro (spécification GTFS Realtime v2) :
//
//   FeedMessage   1 header, 2 entity*
//   FeedHeader    1 version, 3 timestamp
//   FeedEntity    1 id, 2 is_deleted, 3 trip_update, 5 alert
//   TripUpdate    1 trip, 2 stop_time_update*, 5 delay
//   TripDescriptor 1 trip_id, 3 start_date, 4 schedule_relationship (3 = CANCELED, 7 = DELETED), 5 route_id
//   StopTimeUpdate 1 stop_sequence, 2 arrival, 3 departure, 4 stop_id, 5 schedule_relationship (1 = SKIPPED, 2 = NO_DATA)
//   StopTimeEvent 1 delay, 2 time
//   Alert         1 active_period*, 5 informed_entity*, 7 effect, 8 url, 10 header_text, 11 description_text
//   TimeRange     1 start, 2 end
//   EntitySelector 2 route_id, 4 trip, 5 stop_id
//   TranslatedString 1 translation* (1 text, 2 language)
//
// ⛔ Leçons :
//   • un flux illisible, sans en-tête ou figé (horodatage ancien) est une
//     PANNE : jamais « aucun retard » à la place ;
//   • l’absence d’un trajet dans le flux ne veut PAS dire « à l’heure » (un
//     flux ne liste souvent que les trajets perturbés) : on n’affiche alors
//     que l’horaire théorique ;
//   • un retard négatif (int32) est codé sur 10 octets : lecture en BigInt.

import { decoder } from './scan-site.js';

export class RtIllisible extends Error {}

// ---------------------------------------------------------------------------
// Protobuf : varint, longueur préfixée, 32 et 64 bits.
function varint(buf, p) {
  let v = 0n; let decalage = 0n;
  for (let i = 0; i < 10; i++) {
    if (p.i >= buf.length) throw new RtIllisible('flux tronqué');
    const o = buf[p.i++];
    v |= BigInt(o & 0x7f) << decalage;
    if (!(o & 0x80)) return v;
    decalage += 7n;
  }
  throw new RtIllisible('entier mal formé');
}

// Les champs d’un message : Map numéro → [valeurs] (BigInt ou Buffer).
export function champs(buf) {
  const m = new Map(); const p = { i: 0 };
  while (p.i < buf.length) {
    const cle = varint(buf, p);
    const n = Number(cle >> 3n); const type = Number(cle & 7n);
    if (n === 0) throw new RtIllisible('champ 0');
    let v;
    if (type === 0) v = varint(buf, p);
    else if (type === 2) {
      const l = Number(varint(buf, p));
      if (p.i + l > buf.length) throw new RtIllisible('flux tronqué');
      v = buf.subarray(p.i, p.i + l); p.i += l;
    } else if (type === 1) { if (p.i + 8 > buf.length) throw new RtIllisible('flux tronqué'); v = buf.readBigUInt64LE(p.i); p.i += 8; }
    else if (type === 5) { if (p.i + 4 > buf.length) throw new RtIllisible('flux tronqué'); v = BigInt(buf.readUInt32LE(p.i)); p.i += 4; }
    else throw new RtIllisible(`type de champ ${type} inconnu`);
    (m.get(n) ?? m.set(n, []).get(n)).push(v);
  }
  return m;
}

const un = (m, n) => m.get(n)?.[0];
const tous = (m, n) => m.get(n) ?? [];
const chaine = (m, n, max = 300) => { const v = un(m, n); return Buffer.isBuffer(v) ? v.toString('utf8').replace(/\s+/g, ' ').trim().slice(0, max) || null : null; };
const entier = (m, n) => { const v = un(m, n); return typeof v === 'bigint' ? Number(v) : null; };
const signe32 = (m, n) => { const v = un(m, n); return typeof v === 'bigint' ? Number(BigInt.asIntN(32, v)) : null; };
const sous = (m, n) => { const v = un(m, n); return Buffer.isBuffer(v) ? champs(v) : null; };

// Texte traduit : le français s’il existe, sinon la traduction sans langue, sinon la première.
function traduit(m, max) {
  if (!m) return null;
  const t = tous(m, 1).filter(Buffer.isBuffer).map(champs).map((x) => ({ texte: chaine(x, 1, max), langue: (chaine(x, 2) ?? '').toLowerCase() }))
    .filter((x) => x.texte);
  return (t.find((x) => x.langue.startsWith('fr')) ?? t.find((x) => !x.langue) ?? t[0])?.texte ?? null;
}

// La SNCF met du HTML dans ses alertes (<p>, <br>, &nbsp;…) alors que la
// spécification attend du texte simple : on garde les mots, un paragraphe par ligne.
export function texteSimple(t, max) {
  if (!t) return null;
  return decoder(t)
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n').replace(/<\/?[a-z][^>]*>|<!--.*?-->/gi, ' ')
    .replace(/[^\S\n]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n')
    .replace(/ :(?=\p{L})/gu, ' : ')
    .trim().slice(0, max) || null;
}

const date = (s) => (s && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : null);
const instant = (s) => (s ? new Date(s * 1000).toISOString() : null);

export const EFFETS = {
  1: 'pas de service', 2: 'service réduit', 3: 'retards importants', 4: 'déviation', 5: 'service supplémentaire',
  6: 'service modifié', 7: 'autre', 8: null, 9: 'arrêt déplacé', 10: null, 11: 'accessibilité',
};

function trajet(t) {
  return { trajet: chaine(t, 1, 200), service_le: date(chaine(t, 3, 8)), route: chaine(t, 5, 200), relation: entier(t, 4) ?? 0 };
}

/**
 * Lit un flux GTFS-RT.
 * @returns {{ horodatage: string, trajets: object[], alertes: object[] }}
 */
export function lireFlux(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new RtIllisible('flux vide');
  let racine;
  try { racine = champs(buf); } catch (e) { throw e instanceof RtIllisible ? e : new RtIllisible(e.message); }
  const entete = sous(racine, 1);
  if (!entete || !chaine(entete, 1)) throw new RtIllisible('en-tête GTFS-RT absent (ce n’est pas un flux temps réel)');
  const ts = entier(entete, 3);
  if (!ts) throw new RtIllisible('flux sans horodatage');

  const trajets = []; const alertes = [];
  for (const brute of tous(racine, 2)) {
    if (!Buffer.isBuffer(brute)) continue;
    const e = champs(brute);
    if (entier(e, 2)) continue; // is_deleted
    const tu = sous(e, 3);
    if (tu) {
      const t = sous(tu, 1);
      if (!t) continue;
      const d = trajet(t);
      if (!d.trajet) continue;
      trajets.push({
        ...d,
        supprime: d.relation === 3 || d.relation === 7,
        retard_s: signe32(tu, 5),
        arrets: tous(tu, 2).filter(Buffer.isBuffer).map(champs).map((s) => {
          const ev = sous(s, 3) ?? sous(s, 2);
          return {
            seq: entier(s, 1), quai: chaine(s, 4, 200), saute: entier(s, 5) === 1, sans_donnee: entier(s, 5) === 2,
            retard_s: ev ? signe32(ev, 1) : null, heure_s: ev ? entier(ev, 2) : null,
          };
        }),
      });
    }
    const al = sous(e, 5);
    if (al) {
      const cibles = tous(al, 5).filter(Buffer.isBuffer).map(champs).map((s) => {
        const t = sous(s, 4);
        return { route: chaine(s, 2, 200), quai: chaine(s, 5, 200), trajet: t ? chaine(t, 1, 200) : null };
      }).filter((c) => c.route || c.quai || c.trajet);
      alertes.push({
        id: chaine(e, 1, 200),
        entete: texteSimple(traduit(sous(al, 10), 2000), 300)?.replace(/\n/g, ' ') ?? null,
        description: texteSimple(traduit(sous(al, 11), 10_000), 2000),
        url: (() => { const u = traduit(sous(al, 8), 500); return u && /^https:\/\//.test(u) ? u : null; })(),
        effet: EFFETS[entier(al, 7)] ?? null,
        periodes: tous(al, 1).filter(Buffer.isBuffer).map(champs).map((r) => ({ debut: instant(entier(r, 1)), fin: instant(entier(r, 2)) })),
        cibles,
      });
    }
  }
  return { horodatage: instant(ts), trajets, alertes: alertes.filter((a) => a.entete || a.description) };
}

// ---------------------------------------------------------------------------
// Heure de Paris → instant (secondes) : pour un flux qui ne donne que l’heure
// prévue d’un passage, pas son retard.
const PARIS = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function decalageParis(ms) {
  const p = Object.fromEntries(PARIS.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60_000) * 60_000;
}
export function instantParis(jour, heure) {
  const local = Date.UTC(+jour.slice(0, 4), +jour.slice(5, 7) - 1, +jour.slice(8, 10), +heure.slice(0, 2), +heure.slice(3, 5));
  let t = local - decalageParis(local);
  t = local - decalageParis(t);
  return t / 1000;
}

/**
 * Rapproche un flux des passages lus dans les horaires (même source).
 * @param flux      résultat de lireFlux
 * @param passages  [{ trajet, service_le, quai, sequence, arret_id, route, jour, heure }]
 * @returns {{ passages: [{ trajet, service_le, quai, retard_min, etat }], alertes, rapproches }}
 *   etat : 'supprime' (trajet supprimé), 'saute' (ne s’arrête pas ici), null (circule).
 */
export function rapprocher(flux, passages) {
  const parTrajet = new Map();
  for (const t of flux.trajets) {
    const cle = t.trajet;
    (parTrajet.get(cle) ?? parTrajet.set(cle, []).get(cle)).push(t);
  }
  const sortie = []; const vus = new Set();
  for (const p of passages) {
    const candidats = parTrajet.get(p.trajet);
    if (!candidats) continue;
    // Le bon jour de service : celui du flux s’il le dit, sinon le seul candidat.
    const t = candidats.find((x) => x.service_le === p.service_le) ?? (candidats.length === 1 && !candidats[0].service_le ? candidats[0] : null);
    if (!t) continue;
    vus.add(t);
    const base = { trajet: p.trajet, service_le: p.service_le, quai: p.quai };
    if (t.supprime) { sortie.push({ ...base, retard_min: null, etat: 'supprime' }); continue; }
    let s = t.arrets.find((x) => (x.quai && x.quai === p.quai) || (x.seq !== null && p.sequence !== null && x.seq === p.sequence));
    // Propagation (spécification) : le retard du dernier arrêt précédent qui en donne un.
    if (!s && p.sequence !== null) {
      s = t.arrets.filter((x) => x.seq !== null && x.seq < p.sequence && !x.saute && !x.sans_donnee && (x.retard_s !== null || x.heure_s))
        .sort((a, b) => b.seq - a.seq)[0];
    }
    if (s?.saute) { sortie.push({ ...base, retard_min: null, etat: 'saute' }); continue; }
    if (s?.sans_donnee) continue;
    let retard = s ? s.retard_s : null;
    if (retard === null && s?.heure_s && s.quai === p.quai) retard = s.heure_s - instantParis(p.jour, p.heure);
    if (retard === null) retard = t.retard_s;
    if (retard === null) continue; // rien de sûr : l’horaire théorique reste seul affiché
    sortie.push({ ...base, retard_min: Math.round(retard / 60), etat: null });
  }

  // Alertes : celles qui touchent une ligne, un arrêt (quai ou zone) ou un
  // trajet de nos passages. Une alerte du seul réseau (sans ligne ni arrêt)
  // n’est pas gardée : on ne saurait pas dire qui elle concerne.
  const routes = new Set(passages.map((p) => p.route).filter(Boolean));
  const zoneDuQuai = new Map(passages.map((p) => [p.quai, p.arret_id]));
  const zones = new Set(passages.map((p) => p.arret_id));
  const trajets = new Set(passages.map((p) => p.trajet));
  const alertes = [];
  for (const a of flux.alertes) {
    const r = { routes: new Set(), arrets: new Set(), trajets: new Set() };
    for (const c of a.cibles) {
      if (c.trajet && trajets.has(c.trajet)) r.trajets.add(c.trajet);
      else if (c.quai && (zoneDuQuai.has(c.quai) || zones.has(c.quai))) r.arrets.add(zoneDuQuai.get(c.quai) ?? c.quai);
      else if (c.route && routes.has(c.route) && !c.quai && !c.trajet) r.routes.add(c.route);
    }
    if (!r.routes.size && !r.arrets.size && !r.trajets.size) continue;
    alertes.push({ id: a.id, entete: a.entete, description: a.description, url: a.url, effet: a.effet, periodes: a.periodes,
      routes: [...r.routes], arrets: [...r.arrets], trajets: [...r.trajets] });
  }
  return { passages: sortie, alertes, rapproches: vus.size };
}
