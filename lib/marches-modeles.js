// Marchés proposés à une mairie (décision 0067) : relevés sur la page de
// l’office de tourisme, ce sont des DONNÉES (data/marches-modeles.json),
// rattachées au SIREN d’une intercommunalité et désignant leur commune par son
// nom (comparé sans accents ni ponctuation aux communes du territoire : un nom
// absent du territoire ne propose rien). Jamais affichés sans la mairie : elle
// les ajoute en un clic, puis les modifie ou les masque comme les siens.
import { readFileSync } from 'node:fs';
import { lireMarche } from './marches.js';
import { normaliserNom } from './openagenda.js';

const ID = /^[a-z0-9-]{1,60}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function lireSource(s) {
  if (!s || typeof s !== 'object') return { erreur: 'source attendue' };
  const libelle = typeof s.libelle === 'string' ? s.libelle.trim() : '';
  if (!libelle || libelle.length > 200) return { erreur: 'source : libellé de 1 à 200 caractères' };
  let u;
  try { u = new URL(s.url); } catch { return { erreur: 'source : adresse invalide' }; }
  if (u.protocol !== 'https:' || s.url.length > 500) return { erreur: 'source : adresse en https' };
  if (!DATE.test(s.releve ?? '')) return { erreur: 'source : date de relevé AAAA-MM-JJ' };
  return { source: { libelle, url: s.url, releve: s.releve } };
}

export function lireModelesMarches(liste) {
  if (!Array.isArray(liste)) throw new Error('marchés proposés : liste attendue');
  const vus = new Set();
  return liste.map((m) => {
    if (!ID.test(m?.id ?? '') || vus.has(m.id)) throw new Error(`marché proposé : identifiant invalide ou en double (${m?.id})`);
    const epci = m.portee?.epci;
    if (typeof epci !== 'string' || !/^\d{9}$/.test(epci)) throw new Error(`marché ${m.id} : SIREN de l’intercommunalité attendu`);
    if (typeof m.commune !== 'string' || !normaliserNom(m.commune)) throw new Error(`marché ${m.id} : commune attendue`);
    const l = lireMarche(m);
    if (l.erreur) throw new Error(`marché ${m.id} : ${l.erreur}`);
    const s = lireSource(m.source);
    if (s.erreur) throw new Error(`marché ${m.id} : ${s.erreur}`);
    vus.add(m.id);
    return { id: m.id, epci, commune: m.commune, ...l.donnees, source: s.source };
  });
}

let cache = null;
export function modelesMarches() {
  cache ??= lireModelesMarches(JSON.parse(readFileSync(new URL('../data/marches-modeles.json', import.meta.url), 'utf8')));
  return cache;
}

// Marchés proposés à une commune : SIREN de son territoire ET même nom.
export function marchesProposes({ siren, commune }, liste = modelesMarches()) {
  const nom = normaliserNom(commune);
  return liste.filter((m) => m.epci === siren && normaliserNom(m.commune) === nom);
}
