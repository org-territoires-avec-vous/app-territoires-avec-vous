// Référentiel des communes d’un EPCI : geo.api.gouv.fr (BT-03, T06).
//
// Deux appels : l’EPCI (nom) et ses communes (code INSEE, codes postaux,
// population, mairie, département). Les coordonnées sont celles de la MAIRIE
// (champ `mairie`), jamais le centre géométrique : un champ absent reste NULL
// (rien d’inventé). Une réponse mal formée lève une erreur : rien n’est écrit.
const BASE = 'https://geo.api.gouv.fr';
const CHAMPS = 'nom,code,codesPostaux,population,mairie,codeDepartement';

export const SIREN = /^[0-9]{9}$/;
const INSEE = /^[0-9][0-9AB][0-9]{3}$/;

async function lireJson(url, { fetch: f = fetch, delaiMs = 15_000 } = {}) {
  const r = await f(url, { signal: AbortSignal.timeout(delaiMs), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`geo.api.gouv.fr : HTTP ${r.status} pour ${new URL(url).pathname}`);
  return r.json();
}

function point(p) {
  const c = p?.type === 'Point' ? p.coordinates : null;
  if (!Array.isArray(c) || c.length !== 2 || !c.every(Number.isFinite)) return { latitude: null, longitude: null };
  return { longitude: c[0], latitude: c[1] };
}

export function normaliserCommunes(liste) {
  if (!Array.isArray(liste)) throw new Error('geo.api.gouv.fr : liste de communes attendue');
  return liste.map((c) => {
    if (!INSEE.test(c?.code ?? '') || typeof c.nom !== 'string' || !c.nom.trim()) {
      throw new Error(`geo.api.gouv.fr : commune mal formée (${JSON.stringify(c).slice(0, 80)})`);
    }
    return {
      code_insee: c.code,
      nom: c.nom.trim(),
      codes_postaux: Array.isArray(c.codesPostaux) ? c.codesPostaux.filter((x) => /^[0-9]{5}$/.test(x)) : [],
      population: Number.isInteger(c.population) ? c.population : null,
      departement: typeof c.codeDepartement === 'string' ? c.codeDepartement : null,
      ...point(c.mairie),
    };
  });
}

export async function recupererEpci(siren, options = {}) {
  if (!SIREN.test(siren)) throw new Error(`SIREN invalide : ${siren}`);
  const base = options.base ?? BASE;
  const epci = await lireJson(`${base}/epcis/${siren}?fields=nom,code`, options);
  if (epci?.code !== siren || typeof epci.nom !== 'string') throw new Error('geo.api.gouv.fr : EPCI mal formé');
  const communes = normaliserCommunes(await lireJson(`${base}/epcis/${siren}/communes?fields=${CHAMPS}`, options));
  if (communes.length === 0) throw new Error(`geo.api.gouv.fr : aucune commune pour l’EPCI ${siren}`);
  return { siren, nom: epci.nom, communes };
}

// « Mézières-lez-Cléry » → « mezieres-lez-clery »
export function slugifier(nom) {
  return nom.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/œ/g, 'oe').replace(/æ/g, 'ae')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// Commune d’un point (décision 0056, T24) : `/communes?lat=…&lon=…`. Rend
// { code_insee, nom }, ou null si le point n’est dans aucune commune (mer,
// étranger). Coordonnées arrondies à 4 décimales (≈ 10 m) avant l’envoi.
// Une panne ou une réponse mal formée lève une erreur : jamais de commune
// devinée (le formulaire propose alors la liste).
export async function communeAuPoint(latitude, longitude, options = {}) {
  if (![latitude, longitude].every(Number.isFinite) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    throw new Error('position invalide');
  }
  const base = options.base ?? BASE;
  const q = new URLSearchParams({ lat: latitude.toFixed(4), lon: longitude.toFixed(4), fields: 'nom,code', format: 'json' });
  const liste = await lireJson(`${base}/communes?${q}`, { delaiMs: 8_000, ...options });
  if (!Array.isArray(liste)) throw new Error('geo.api.gouv.fr : liste de communes attendue');
  if (liste.length === 0) return null;
  const c = liste[0];
  if (!INSEE.test(c?.code ?? '') || typeof c.nom !== 'string' || !c.nom.trim()) throw new Error('geo.api.gouv.fr : commune mal formée');
  return { code_insee: c.code, nom: c.nom.trim() };
}
