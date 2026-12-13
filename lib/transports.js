// Bus et trains (T30, décision 0061) : les horaires théoriques publiés en
// données ouvertes (GTFS) par la Région (cars Rémi) et la SNCF (trains), lus
// une fois par jour par une tâche planifiée, réduits aux arrêts proches des
// communes servies et aux 14 prochains jours, puis écrits en base par une
// fonction d’entrée. Aucun appel aux sources pendant une requête d’habitant ;
// aucun horaire recopié à la main (MAT avait les siens dans son code, et une
// erreur de recopie : ses horaires « vacances » de l’arrêt Mairie étaient ceux
// du Bréau).
//
// ⛔ Source injoignable, archive illisible ou horaires qui ne couvrent plus
// aujourd’hui : on garde les derniers horaires, datés, et la supervision le
// signale. Jamais « aucun départ » à la place d’une panne.
import { avantContexte } from '../db/contexte.js';
import { alerter, lireConfig } from './supervision.js';
import { heureDeParis } from './dechetteries.js';
import { GtfsIllisible, lireArchive, extraire } from './gtfs.js';

export const RAYON_ARRETS_KM = 12; // arrêts gardés autour des mairies servies
export const JOURS = 14;           // départs gardés : aujourd’hui et les 13 jours suivants
const TAILLE_MAX = 150 * 1024 * 1024;

export class SourceIndisponible extends Error {}

export async function telecharger(url, f = globalThis.fetch) {
  let r;
  try {
    r = await f(url, { headers: { 'user-agent': 'territoires-avec-vous' }, signal: AbortSignal.timeout(180_000) });
  } catch (e) {
    throw new SourceIndisponible(e.message);
  }
  if (!r.ok) throw new SourceIndisponible(`HTTP ${r.status}`);
  if (Number(r.headers.get('content-length')) > TAILLE_MAX) throw new SourceIndisponible('archive trop volumineuse');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > TAILLE_MAX) throw new SourceIndisponible('archive trop volumineuse');
  return buf;
}

// Une source : téléchargée, lue, réduite. Toute anomalie est une panne.
export async function lireSource(source, points, { fetch: f = globalThis.fetch, aujourdhui }) {
  const buf = await telecharger(source.url, f);
  let r;
  try {
    r = await extraire(await lireArchive(buf), { points, rayonKm: RAYON_ARRETS_KM, debut: aujourdhui, jours: JOURS });
  } catch (e) {
    if (e instanceof GtfsIllisible) throw new SourceIndisponible(e.message);
    throw e;
  }
  if (!r.couvre_jusqu || r.couvre_jusqu < aujourdhui) throw new SourceIndisponible(`horaires périmés (couvrent jusqu’au ${r.couvre_jusqu ?? '?'})`);
  return r;
}

// La tâche (appelée toutes les heures) : chaque source à relire (plus de 20 h
// depuis la dernière réussite) l’est, une par une ; une source en panne
// n’empêche pas l’autre. Au-delà de deux jours sans lecture réussie, une
// alerte par jour au super-admin.
export async function tacheTransports(pool, { fetch: f = globalThis.fetch, envoyerMail = null, config = lireConfig(), maintenant = new Date() } = {}) {
  const { rows: sources } = await avantContexte(pool, (q) => q.query('SELECT id, url FROM app.transports_a_lire()'));
  if (!sources.length) return { etat: 'a_jour' };
  const { rows: points } = await avantContexte(pool, (q) => q.query('SELECT latitude::float8 AS latitude, longitude::float8 AS longitude FROM app.transports_points()'));
  const aujourdhui = heureDeParis(maintenant).date;
  const resultats = [];
  for (const s of sources) {
    try {
      const r = await lireSource(s, points, { fetch: f, aujourdhui });
      const { rows: [x] } = await avantContexte(pool, (q) => q.query('SELECT app.transports_importer($1, $2, $3, $4) AS n',
        [s.id, JSON.stringify(r.arrets), JSON.stringify(r.departs), r.couvre_jusqu]));
      resultats.push(x.n < 0 ? { source: s.id, etat: 'occupe' } : { source: s.id, etat: 'ok', arrets: r.arrets.length, departs: x.n });
    } catch (e) {
      if (!(e instanceof SourceIndisponible)) throw e;
      const { rows: [x] } = await avantContexte(pool, (q) => q.query('SELECT app.transports_echec($1, $2) AS reussite', [s.id, e.message]));
      const derniere = x.reussite ? new Date(x.reussite) : null;
      let alerte = false;
      if (!derniere || maintenant - derniere > 2 * 86400_000) {
        alerte = await alerter(pool, envoyerMail, config, `transports:${s.id}:${aujourdhui}`, `horaires de bus et de trains non mis à jour (${s.id})`,
          `La source « ${s.id} » ne répond pas ou est illisible (${e.message}). Dernière lecture réussie : ${derniere ? derniere.toISOString() : 'jamais'}. Les habitants voient les derniers horaires lus, avec leur date.`);
      }
      resultats.push({ source: s.id, etat: 'echec', motif: e.message, alerte });
    }
  }
  return { etat: 'fait', sources: resultats };
}
