// Carburants (T29, décision 0058) : lecture du flux public « prix des
// carburants en France — flux instantané v2 », une fois par heure, pour les
// seuls départements des communes servies ; écriture en base par une fonction
// d’entrée. Aucun appel au flux pendant une requête d’habitant.
//
// ⛔ Leçons de MAT (ADR-0033, ADR-0047) :
//   • le flux ne porte AUCUNE enseigne : on ne cherche pas de marque, la
//     station garde ce que dit la source (adresse, ville) tant que
//     l’intercommunalité ne l’a pas nommée par son identifiant ;
//   • chaque carburant a SA date : un prix sans date est écarté, jamais daté
//     d’après un autre carburant ;
//   • flux injoignable ou mal formé : on garde les derniers prix, datés, et la
//     supervision le signale.
//
// Enseignes (porteur, 13 décembre 2026 ; migration 0040) : lues une fois par
// jour dans OpenStreetMap, PAR L’IDENTIFIANT du flux (`ref:FR:prix-carburants`)
// — jamais par une adresse ni un nom. Le nom saisi par l’intercommunalité
// passe toujours avant.
import { avantContexte } from '../db/contexte.js';
import { alerter, lireConfig } from './supervision.js';
import { heureDeParis } from './dechetteries.js';

// Instance d’OpenStreetMap France, hébergée en France : overpass-api.de coupe
// les connexions venant de centres de données (Render en recette : aucune
// enseigne lue, constat du 13 décembre 2026).
export const OVERPASS = process.env.OVERPASS_URL || 'https://overpass.openstreetmap.fr/api/interpreter';
export const SOURCE = 'https://data.economie.gouv.fr/api/explore/v2.1/catalog/datasets/prix-des-carburants-en-france-flux-instantane-v2/exports/json';
export const CARBURANTS = ['gazole', 'e10', 'sp95', 'sp98', 'e85', 'gplc'];
const DEPARTEMENT = /^[0-9][0-9AB][0-9]?$/;

// Une date du flux en ISO UTC. Sans fuseau, c’est l’heure de Paris (heure
// légale de la source) : on cherche le décalage qui la fait tomber juste.
export function dateUtc(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/.test(v)) return null;
  const s = v.replace(' ', 'T');
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const naif = new Date(`${s}Z`);
  if (Number.isNaN(naif.getTime())) return null;
  for (const h of [1, 2]) {
    const essai = new Date(naif.getTime() - h * 3600_000);
    const p = heureDeParis(essai);
    if (`${p.date}T${p.heure}` === s.slice(0, 16)) return essai.toISOString();
  }
  return null;
}

// Coordonnées : `geom` en degrés ; à défaut `latitude`/`longitude`, que le
// flux donne multipliées par 100 000 (« 4786700 »).
function position(r) {
  let lat = Number(r.geom?.lat); let lon = Number(r.geom?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || r.geom?.lat == null) {
    lat = Number(r.latitude); lon = Number(r.longitude);
    if (r.latitude == null || r.longitude == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return { latitude: null, longitude: null };
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) { lat /= 100000; lon /= 100000; }
  }
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return { latitude: null, longitude: null };
  return { latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lon * 1e6) / 1e6 };
}

const texte = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');

// Un enregistrement du flux ⇒ une station, ou null s’il est inutilisable.
export function lireStation(r) {
  if (!r || typeof r !== 'object') return null;
  const id = texte(r.id, 12);
  const cp = texte(r.cp, 5).padStart(5, '0');
  const departement = texte(r.code_departement, 3);
  if (!/^[0-9]{6,10}$/.test(id) || !/^[0-9]{5}$/.test(cp) || !DEPARTEMENT.test(departement)) return null;
  const prix = [];
  for (const c of CARBURANTS) {
    const p = Number(r[`${c}_prix`]);
    const maj = dateUtc(r[`${c}_maj`]);
    // Un prix sans date, ou hors de toute vraisemblance, n’est pas gardé.
    if (r[`${c}_prix`] == null || !Number.isFinite(p) || p <= 0.3 || p >= 5 || !maj) continue;
    prix.push({ carburant: c, prix: Math.round(p * 1000) / 1000, maj });
  }
  return { id, departement, cp, adresse: texte(r.adresse, 300), ville: texte(r.ville, 120), ...position(r), prix };
}

export class FluxIndisponible extends Error {}

// Le flux d’un département. Toute réponse qui n’est pas une liste de stations
// est une panne : jamais « 0 station » silencieux.
export async function lireDepartement(dep, f = globalThis.fetch) {
  const url = `${SOURCE}?${new URLSearchParams({ where: `code_departement="${dep}"` })}`;
  let r;
  try {
    r = await f(url, { headers: { accept: 'application/json', 'user-agent': 'territoires-avec-vous' }, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new FluxIndisponible(`département ${dep} : ${e.message}`);
  }
  if (!r.ok) throw new FluxIndisponible(`département ${dep} : HTTP ${r.status}`);
  let corps;
  try { corps = await r.json(); } catch { throw new FluxIndisponible(`département ${dep} : réponse illisible`); }
  if (!Array.isArray(corps)) throw new FluxIndisponible(`département ${dep} : réponse mal formée`);
  const stations = corps.map(lireStation).filter((s) => s && s.departement === dep);
  if (!stations.length) throw new FluxIndisponible(`département ${dep} : aucune station lisible`);
  return stations;
}

// La tâche horaire. Tout ou rien : un département en panne, et rien n’est
// écrit (les derniers prix restent, avec leur date). Au-delà de trois heures
// sans lecture réussie, une alerte par jour au super-admin.
export async function tacheCarburants(pool, { fetch: f = globalThis.fetch, envoyerMail = null, config = lireConfig(), maintenant = new Date() } = {}) {
  const { rows } = await avantContexte(pool, (q) => q.query('SELECT d FROM app.carburants_a_lire() d'));
  const departements = rows.map((x) => x.d);
  if (!departements.length) return { etat: 'a_jour' };
  try {
    const stations = (await Promise.all(departements.map((d) => lireDepartement(d, f)))).flat();
    const { rows: [r] } = await avantContexte(pool, (q) => q.query('SELECT app.carburants_importer($1, $2) AS n', [departements, JSON.stringify(stations)]));
    return r.n < 0 ? { etat: 'occupe' } : { etat: 'ok', departements, stations: r.n };
  } catch (e) {
    if (!(e instanceof FluxIndisponible)) throw e;
    const { rows: [r] } = await avantContexte(pool, (q) => q.query('SELECT app.carburants_echec($1) AS reussite', [e.message]));
    const derniere = r.reussite ? new Date(r.reussite) : null;
    let alerte = false;
    if (!derniere || maintenant - derniere > 3 * 3600_000) {
      alerte = await alerter(pool, envoyerMail, config, `carburants:${heureDeParis(maintenant).date}`, 'prix des carburants non mis à jour',
        `Le flux des prix des carburants ne répond pas (${e.message}). Dernière lecture réussie : ${derniere ? derniere.toISOString() : 'jamais'}. Les habitants voient les derniers prix, avec leur date.`);
    }
    return { etat: 'echec', motif: e.message, alerte };
  }
}

// Position envoyée par « Autour de moi » : arrondie à deux décimales (≈ 1 km),
// jamais enregistrée. Absente ou invalide ⇒ la mairie.
export function positionArrondie(lat, lon) {
  const a = Number(lat); const o = Number(lon);
  if (lat === undefined || lon === undefined || lat === '' || lon === '' || !Number.isFinite(a) || !Number.isFinite(o)) return null;
  if (Math.abs(a) > 90 || Math.abs(o) > 180) return null;
  return { latitude: Math.round(a * 100) / 100, longitude: Math.round(o * 100) / 100 };
}

// ---------------------------------------------------------------------------
// Enseignes, depuis OpenStreetMap (service Overpass).

// La requête d’un département : les objets qui portent l’identifiant du flux,
// étiquettes seules (pas de géométrie). Hors outre-mer, un département est de
// niveau 6 : au niveau 4, « 24 » serait la région Centre-Val de Loire.
export function requeteEnseignes(dep) {
  const niveau = dep.length === 3 ? '^(4|6)$' : '^6$';
  return `[out:json][timeout:90];area["boundary"="administrative"]["ref:INSEE"="${dep}"]["admin_level"~"${niveau}"]->.d;`
    + 'nwr(area.d)["ref:FR:prix-carburants"];out tags;';
}

// Les éléments d’une réponse Overpass ⇒ [{ id, enseigne }]. Seule la marque
// (`brand`) compte : un `name` est souvent celui du lieu, pas l’enseigne. Un
// identifiant que deux objets donnent à deux marques différentes : aucune.
export function lireEnseignes(elements) {
  const vues = new Map();
  for (const e of elements) {
    const t = e?.tags;
    if (!t || typeof t !== 'object') continue;
    const marque = texte(t.brand, 81);
    const ids = texte(t['ref:FR:prix-carburants'], 200).split(';').map((x) => x.trim()).filter((x) => /^[0-9]{6,10}$/.test(x));
    for (const id of ids) {
      if (!vues.has(id)) vues.set(id, new Set());
      if (marque && marque.length <= 80) vues.get(id).add(marque);
      else vues.get(id).add(null);
    }
  }
  const liste = [];
  for (const [id, marques] of vues) {
    const m = [...marques];
    if (m.length === 1 && m[0]) liste.push({ id, enseigne: m[0] });
  }
  return liste;
}

// Les enseignes d’un département. Une réponse qui n’est pas une réponse
// Overpass, ou aucun objet repéré : panne, jamais « aucune enseigne » silencieux.
export async function lireEnseignesDepartement(dep, f = globalThis.fetch) {
  let r;
  try {
    r = await f(OVERPASS, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'territoires-avec-vous' },
      body: new URLSearchParams({ data: requeteEnseignes(dep) }).toString(),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (e) {
    throw new FluxIndisponible(`enseignes du département ${dep} : ${e.message}`);
  }
  if (!r.ok) throw new FluxIndisponible(`enseignes du département ${dep} : HTTP ${r.status}`);
  let corps;
  try { corps = await r.json(); } catch { throw new FluxIndisponible(`enseignes du département ${dep} : réponse illisible`); }
  if (!corps || !Array.isArray(corps.elements)) throw new FluxIndisponible(`enseignes du département ${dep} : réponse mal formée`);
  if (corps.remark && /error|timed out/i.test(String(corps.remark))) throw new FluxIndisponible(`enseignes du département ${dep} : ${texte(corps.remark, 200)}`);
  if (!corps.elements.length) throw new FluxIndisponible(`enseignes du département ${dep} : aucune station repérée`);
  return lireEnseignes(corps.elements);
}

// La tâche quotidienne (lancée avec celle des prix). Tout ou rien ; une panne
// garde les enseignes déjà lues et s’affiche dans la console du territoire
// (pas d’alerte : un nom manque, aucun prix n’est faux).
export async function tacheEnseignes(pool, { fetch: f = globalThis.fetch } = {}) {
  const { rows } = await avantContexte(pool, (q) => q.query('SELECT d FROM app.carburants_enseignes_a_lire() d'));
  const departements = rows.map((x) => x.d);
  if (!departements.length) return { etat: 'a_jour' };
  try {
    const enseignes = [];
    // Un département après l’autre : le service Overpass limite les requêtes simultanées.
    for (const d of departements) enseignes.push(...(await lireEnseignesDepartement(d, f)));
    const { rows: [r] } = await avantContexte(pool, (q) => q.query('SELECT app.carburants_enseignes($1, $2) AS n', [departements, JSON.stringify(enseignes)]));
    return r.n < 0 ? { etat: 'occupe' } : { etat: 'ok', departements, enseignes: r.n };
  } catch (e) {
    if (!(e instanceof FluxIndisponible)) throw e;
    await avantContexte(pool, (q) => q.query('SELECT app.carburants_enseignes_echec($1)', [e.message]));
    return { etat: 'echec', motif: e.message };
  }
}
