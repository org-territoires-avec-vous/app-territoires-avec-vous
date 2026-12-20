// Lecture d’un fichier GTFS (horaires théoriques publiés en données ouvertes,
// décision 0062) : une archive zip, lue SANS dépendance (zlib de Node), puis
// réduite aux seuls arrêts proches des communes servies et aux départs des
// prochains jours. Rien n’est recopié à la main : tout vient de la source.
//
// ⛔ Leçons :
//   • une archive illisible, un fichier manquant ou des horaires qui ne
//     couvrent pas aujourd’hui sont des PANNES, jamais « 0 départ » ;
//   • un horaire GTFS peut dépasser 24:00 (service de nuit) : il appartient
//     au lendemain, jamais à la veille ;
//   • un arrêt où le car ne fait que déposer (pickup_type = 1) ou qui est le
//     terminus du trajet n’est pas un départ ;
//   • la SNCF met le numéro du train dans trip_headsign : la destination est
//     alors le dernier arrêt du trajet.
import { inflateRaw, createInflateRaw } from 'node:zlib';
import { Readable } from 'node:stream';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

export class GtfsIllisible extends Error {}

// ---------------------------------------------------------------------------
// Archive zip : répertoire central (fin de fichier), puis chaque entrée.
export function entreesZip(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new GtfsIllisible('archive vide ou tronquée');
  let fin = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { fin = i; break; }
  }
  if (fin < 0) throw new GtfsIllisible('archive zip illisible');
  const nombre = buf.readUInt16LE(fin + 10);
  let p = buf.readUInt32LE(fin + 16);
  const entrees = new Map();
  for (let n = 0; n < nombre; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new GtfsIllisible('répertoire de l’archive illisible');
    const methode = buf.readUInt16LE(p + 10);
    const taille = buf.readUInt32LE(p + 20);
    const lNom = buf.readUInt16LE(p + 28); const lExtra = buf.readUInt16LE(p + 30); const lCom = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nom = buf.toString('utf8', p + 46, p + 46 + lNom).split('/').pop();
    if (taille === 0xffffffff || local === 0xffffffff) throw new GtfsIllisible('archive zip64 non prise en charge');
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) throw new GtfsIllisible(`entrée ${nom} illisible`);
    const debut = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    if (debut + taille > buf.length) throw new GtfsIllisible(`entrée ${nom} tronquée`);
    if (nom && (methode === 0 || methode === 8)) entrees.set(nom, { methode, donnees: buf.subarray(debut, debut + taille) });
    p += 46 + lNom + lExtra + lCom;
  }
  return entrees;
}

// Une ligne CSV (RFC 4180 : guillemets, guillemets doublés).
export function decouper(ligne) {
  const out = []; let c = ''; let q = false;
  for (let i = 0; i < ligne.length; i++) {
    const ch = ligne[i];
    if (q) {
      if (ch === '"') { if (ligne[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(c); c = ''; } else c += ch;
  }
  out.push(c);
  return out;
}

// Les enregistrements d’un fichier texte de l’archive, un par un (stop_times
// de la SNCF : 70 Mo décompressés — jamais tout en mémoire).
export async function* enregistrements(entrees, nom) {
  const e = entrees.get(nom);
  if (!e) return;
  const flux = e.methode === 0 ? Readable.from([e.donnees]) : Readable.from([e.donnees]).pipe(createInflateRaw());
  let entete = null;
  for await (const brute of createInterface({ input: flux, crlfDelay: Infinity })) {
    const ligne = entete ? brute : brute.replace(/^﻿/, '');
    if (!ligne.trim()) continue;
    const v = decouper(ligne);
    if (!entete) { entete = v.map((x) => x.trim()); continue; }
    const r = {};
    for (let i = 0; i < entete.length; i++) r[entete[i]] = (v[i] ?? '').trim();
    yield r;
  }
}

export async function lireArchive(buf) {
  const entrees = entreesZip(buf);
  for (const f of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) {
    if (!entrees.has(f)) throw new GtfsIllisible(`fichier ${f} absent de l’archive`);
  }
  if (!entrees.has('calendar.txt') && !entrees.has('calendar_dates.txt')) throw new GtfsIllisible('aucun calendrier dans l’archive');
  // Vérifie qu’une entrée compressée se décompresse (archive corrompue = panne).
  const stops = entrees.get('stops.txt');
  if (stops.methode === 8) await promisify(inflateRaw)(stops.donnees).catch(() => { throw new GtfsIllisible('archive corrompue'); });
  return (nom) => enregistrements(entrees, nom);
}

// ---------------------------------------------------------------------------
// Dates : chaînes « AAAA-MM-JJ » (jour de Paris), arithmétique en UTC.
const versGtfs = (j) => j.replaceAll('-', '');
export function ajouterJours(jour, n) {
  const d = new Date(`${jour}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const JOURS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export function distanceKm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

// Train : type « rail » GTFS (2) et types étendus 100-117. Le reste est un car.
const estTrain = (type) => { const t = Number(type); return t === 2 || (t >= 100 && t <= 117); };
const COULEUR = /^[0-9a-f]{6}$/i;
const texte = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// Destination lisible : la girouette, sauf si elle n’est qu’un numéro (SNCF)
// ou vide — alors le dernier arrêt du trajet. Flèches finales retirées.
export function destination(girouette, dernierArret) {
  const g = texte(girouette, 120).replace(/\s*(->|→|>)\s*$/, '').trim();
  if (g && !/^\d+$/.test(g)) return g;
  return texte(dernierArret, 120) || null;
}

/**
 * Les arrêts proches des points donnés et leurs départs sur [debut, debut + jours[.
 * @param lire        (nom) => itérable asynchrone d’enregistrements
 * @param points      [{ latitude, longitude }] : les mairies des communes servies
 * @param rayonKm     distance maximale d’un arrêt à l’un des points
 * @param debut       premier jour (AAAA-MM-JJ, heure de Paris)
 * @param jours       nombre de jours
 * @returns {{ arrets, departs, couvre_jusqu: string|null }}
 */
export async function extraire(lire, { points, rayonKm = 12, debut, jours = 14 }) {
  const fenetre = Array.from({ length: jours }, (_, i) => ajouterJours(debut, i));
  // Un trajet peut partir la veille de la fenêtre et passer après minuit.
  const servis = [ajouterJours(debut, -1), ...fenetre];

  // Arrêts : quais retenus (près d’un point), regroupés sous leur zone d’arrêt.
  const noms = new Map(); const zones = new Map(); const quais = new Map();
  for await (const s of lire('stops.txt')) {
    if (!s.stop_id) continue;
    noms.set(s.stop_id, texte(s.stop_name, 120));
    const type = s.location_type || '0';
    const lat = Number(s.stop_lat); const lon = Number(s.stop_lon);
    const situe = s.stop_lat !== '' && s.stop_lon !== '' && Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0);
    if (type === '1') { if (situe) zones.set(s.stop_id, { lat, lon }); continue; }
    if (type !== '0' || !situe) continue;
    if (!points.some((p) => distanceKm(p.latitude, p.longitude, lat, lon) <= rayonKm)) continue;
    quais.set(s.stop_id, { zone: s.parent_station || s.stop_id, lat, lon });
  }

  const lignes = new Map();
  for await (const r of lire('routes.txt')) {
    lignes.set(r.route_id, {
      ligne: texte(r.route_short_name, 20) || texte(r.route_long_name, 60) || null,
      nom_ligne: texte(r.route_long_name, 120) || null,
      couleur: COULEUR.test(r.route_color) ? r.route_color.toLowerCase() : null,
      train: estTrain(r.route_type),
    });
  }

  // Services actifs, jour par jour.
  const actifs = new Map(servis.map((j) => [j, new Set()]));
  let couvre = null;
  for await (const c of lire('calendar.txt')) {
    if (c.end_date && (!couvre || c.end_date > couvre)) couvre = c.end_date;
    for (const j of servis) {
      const g = versGtfs(j);
      if (c.start_date <= g && g <= c.end_date && c[JOURS[new Date(`${j}T12:00:00Z`).getUTCDay()]] === '1') actifs.get(j).add(c.service_id);
    }
  }
  const parGtfs = new Map(servis.map((j) => [versGtfs(j), j]));
  for await (const c of lire('calendar_dates.txt')) {
    if (c.exception_type === '1' && (!couvre || c.date > couvre)) couvre = c.date;
    const j = parGtfs.get(c.date);
    if (!j) continue;
    if (c.exception_type === '1') actifs.get(j).add(c.service_id); else if (c.exception_type === '2') actifs.get(j).delete(c.service_id);
  }
  const joursDuService = new Map();
  for (const [j, set] of actifs) for (const s of set) (joursDuService.get(s) ?? joursDuService.set(s, []).get(s)).push(j);

  const trajets = new Map();
  for await (const t of lire('trips.txt')) {
    if (!joursDuService.has(t.service_id) || !lignes.has(t.route_id)) continue;
    trajets.set(t.trip_id, { route: t.route_id, service: t.service_id, girouette: t.trip_headsign });
  }

  // stop_times : un passage, puis le dernier arrêt de chaque trajet retenu.
  const passages = []; const dernier = new Map();
  for await (const st of lire('stop_times.txt')) {
    if (!trajets.has(st.trip_id)) continue;
    const seq = Number(st.stop_sequence);
    const d = dernier.get(st.trip_id);
    if (!d || seq > d.seq) dernier.set(st.trip_id, { seq, stop: st.stop_id });
    if (!quais.has(st.stop_id) || st.pickup_type === '1') continue;
    const h = /^(\d{1,3}):(\d{2})/.exec(st.departure_time || st.arrival_time);
    if (!h) continue;
    passages.push({ trip: st.trip_id, stop: st.stop_id, seq, minutes: Number(h[1]) * 60 + Number(h[2]) });
  }

  const dansFenetre = new Set(fenetre);
  const departs = new Map(); const zonesServies = new Map();
  for (const p of passages) {
    const t = trajets.get(p.trip);
    const fin = dernier.get(p.trip);
    if (fin && fin.seq === p.seq) continue; // terminus : on y arrive, on n’en part pas
    const l = lignes.get(t.route);
    const zone = quais.get(p.stop).zone;
    const dest = destination(t.girouette, noms.get(fin?.stop));
    const decalage = Math.floor(p.minutes / 1440);
    const m = p.minutes % 1440;
    const heure = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    for (const j of joursDuService.get(t.service) ?? []) {
      const jour = ajouterJours(j, decalage);
      if (!dansFenetre.has(jour)) continue;
      const cle = `${zone}|${jour}|${heure}|${l.ligne}|${dest}`;
      if (departs.has(cle)) continue;
      // Trajet, jour de service, quai, ligne et rang : de quoi rapprocher le
      // départ d’un flux temps réel (décision 0063).
      departs.set(cle, { arret: zone, jour, heure, ligne: l.ligne, nom_ligne: l.nom_ligne, couleur: l.couleur, destination: dest, train: l.train,
        trajet: p.trip, service_le: j, quai: p.stop, route: t.route, sequence: Number.isFinite(p.seq) ? p.seq : null });
      zonesServies.set(zone, (zonesServies.get(zone) ?? false) || l.train);
    }
  }

  // Un arrêt sans aucun départ dans la fenêtre n’est pas gardé (arrêt de
  // descente seule, ligne saisonnière hors saison).
  const arrets = [];
  for (const [zone, train] of zonesServies) {
    const z = zones.get(zone);
    const membres = [...quais.entries()].filter(([, q]) => q.zone === zone);
    const lat = z?.lat ?? membres.reduce((s, [, q]) => s + q.lat, 0) / membres.length;
    const lon = z?.lon ?? membres.reduce((s, [, q]) => s + q.lon, 0) / membres.length;
    arrets.push({ id: zone, nom: noms.get(zone) || noms.get(membres[0][0]) || zone,
      latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lon * 1e6) / 1e6, train });
  }
  const couvreJusqu = couvre && /^\d{8}$/.test(couvre) ? `${couvre.slice(0, 4)}-${couvre.slice(4, 6)}-${couvre.slice(6)}` : null;
  return { arrets, departs: [...departs.values()], couvre_jusqu: couvreJusqu };
}
