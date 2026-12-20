// Info trafic (décision 0063) : les flux GTFS-RT (retards, suppressions,
// alertes) lus toutes les deux minutes par une tâche, rapprochés des départs
// lus dans les horaires, écrits en base. Comme pour les horaires : aucun
// appel aux flux pendant une requête d’habitant.
//
// ⛔ Flux injoignable, illisible ou figé : la panne est notée, et ce qui avait
// été lu cesse d’être affiché au bout de 15 minutes (fraîcheur vérifiée en
// base). Jamais « à l’heure » ni « aucune perturbation » à la place d’une panne.
import { avantContexte } from '../db/contexte.js';
import { alerter, lireConfig } from './supervision.js';
import { heureDeParis } from './dechetteries.js';
import { RtIllisible, lireFlux, rapprocher } from './gtfs-rt.js';

const TAILLE_MAX = 30 * 1024 * 1024;
export const FIGE_MINUTES = 30; // un flux dont l’en-tête a plus de 30 min est figé

export class FluxIndisponible extends Error {}

export async function telechargerFlux(url, f = globalThis.fetch) {
  let r;
  try {
    r = await f(url, { headers: { 'user-agent': 'territoires-avec-vous', accept: 'application/x-protobuf, application/octet-stream' }, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new FluxIndisponible(e.message);
  }
  if (!r.ok) throw new FluxIndisponible(`HTTP ${r.status}`);
  if (Number(r.headers.get('content-length')) > TAILLE_MAX) throw new FluxIndisponible('flux trop volumineux');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > TAILLE_MAX) throw new FluxIndisponible('flux trop volumineux');
  return buf;
}

// La période d’une alerte à retenir : celle en cours, sinon la prochaine ;
// aucune (toutes passées) : l’alerte n’est plus d’actualité.
export function periode(periodes, maintenant) {
  if (!periodes.length) return { debut: null, fin: null };
  const t = maintenant.toISOString();
  const enCours = periodes.find((p) => (!p.debut || p.debut <= t) && (!p.fin || p.fin > t));
  if (enCours) return enCours;
  return periodes.filter((p) => p.debut && p.debut > t).sort((a, b) => (a.debut < b.debut ? -1 : 1))[0] ?? null;
}

// Un flux : téléchargé, lu, vérifié (pas figé), rapproché des passages.
export async function lireFluxSource(flux, passages, { fetch: f = globalThis.fetch, maintenant = new Date() } = {}) {
  const buf = await telechargerFlux(flux.url, f);
  let lu;
  try {
    lu = lireFlux(buf);
  } catch (e) {
    if (e instanceof RtIllisible) throw new FluxIndisponible(e.message);
    throw e;
  }
  if (maintenant - Date.parse(lu.horodatage) > FIGE_MINUTES * 60_000) throw new FluxIndisponible(`flux figé (horodaté ${lu.horodatage})`);
  const r = rapprocher(lu, passages);
  const alertes = [];
  for (const a of r.alertes) {
    if (!a.id) continue;
    const p = periode(a.periodes, maintenant);
    if (!p) continue;
    alertes.push({ ...a, debut: p.debut, fin: p.fin });
  }
  return { horodatage: lu.horodatage, passages: r.passages, alertes, rapproches: r.rapproches, trajets: lu.trajets.length };
}

// La tâche (appelée chaque minute) : chaque flux dû est lu ; un flux en panne
// n’empêche pas l’autre. Au-delà d’une heure sans lecture réussie, une alerte
// par jour au super-admin.
export async function tacheTempsReel(pool, { fetch: f = globalThis.fetch, envoyerMail = null, config = lireConfig(), maintenant = new Date() } = {}) {
  const { rows: flux } = await avantContexte(pool, (q) => q.query('SELECT id, source, url, reussite_le FROM app.transports_flux_a_lire()'));
  const resultats = [];
  for (const x of flux) {
    try {
      const { rows: passages } = await avantContexte(pool, (q) => q.query('SELECT * FROM app.transports_flux_passages($1)', [x.source]));
      const r = await lireFluxSource(x, passages, { fetch: f, maintenant });
      const { rows: [n] } = await avantContexte(pool, (q) => q.query('SELECT app.transports_flux_importer($1, $2, $3, $4, $5) AS n',
        [x.id, r.horodatage, JSON.stringify(r.passages), JSON.stringify(r.alertes), r.rapproches]));
      resultats.push(n.n < 0 ? { flux: x.id, etat: 'occupe' } : { flux: x.id, etat: 'ok', passages: n.n, alertes: r.alertes.length, rapproches: r.rapproches });
    } catch (e) {
      if (!(e instanceof FluxIndisponible)) throw e;
      const { rows: [r] } = await avantContexte(pool, (q) => q.query('SELECT app.transports_flux_echec($1, $2) AS reussite', [x.id, e.message]));
      const derniere = r.reussite ? new Date(r.reussite) : null;
      let alerte = false;
      if (!derniere || maintenant - derniere > 3600_000) {
        alerte = await alerter(pool, envoyerMail, config, `transports-rt:${x.id}:${heureDeParis(maintenant).date}`, `info trafic indisponible (${x.id})`,
          `Le flux temps réel « ${x.id} » (${x.url}) ne répond pas ou est illisible (${e.message}). Dernière lecture réussie : ${derniere ? derniere.toISOString() : 'jamais'}. Les habitants voient « info trafic indisponible » et les horaires théoriques.`);
      }
      resultats.push({ flux: x.id, etat: 'echec', motif: e.message, alerte });
    }
  }
  return { etat: flux.length ? 'fait' : 'a_jour', flux: resultats };
}
