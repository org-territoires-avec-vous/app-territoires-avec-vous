// Modèles de FAQ du territoire pour MEL (décision 0060) : règles d’un
// département ou d’une intercommunalité, reprises de MAT, que l’intercommunalité
// ajoute en un clic à la FAQ de son territoire puis modifie à sa guise.
// Les modèles sont des DONNÉES (data/mel-modeles.json), rattachées à un numéro
// de département ou au SIREN d’une intercommunalité : jamais proposés ailleurs.
import { readFileSync } from 'node:fs';
import { lireCategorie, lireIcone } from './mel-categories.js';

const ID = /^[a-z0-9-]{1,60}$/;

export function lireModeles(liste) {
  if (!Array.isArray(liste)) throw new Error('modèles de MEL : liste attendue');
  const vus = new Set();
  return liste.map((m) => {
    const p = m?.portee ?? {};
    const departement = typeof p.departement === 'string' ? p.departement : null;
    const epci = typeof p.epci === 'string' ? p.epci : null;
    if (!ID.test(m?.id ?? '') || vus.has(m.id)) throw new Error(`modèle de MEL : identifiant invalide ou en double (${m?.id})`);
    if ((departement === null) === (epci === null)) throw new Error(`modèle ${m.id} : portée = un département OU un SIREN`);
    if (departement !== null && !/^(\d{2,3}|2[AB])$/.test(departement)) throw new Error(`modèle ${m.id} : département invalide`);
    if (epci !== null && !/^\d{9}$/.test(epci)) throw new Error(`modèle ${m.id} : SIREN invalide`);
    for (const [champ, max] of [['question', 300], ['reponse', 2000], ['motif', 2000], ['origine', 300]]) {
      if (typeof m[champ] !== 'string' || !m[champ].trim() || m[champ].length > max) throw new Error(`modèle ${m.id} : ${champ} invalide`);
    }
    const c = lireCategorie(m.categorie); const i = lireIcone(m.icone);
    if (c.erreur || !c.categorie) throw new Error(`modèle ${m.id} : catégorie de MEL attendue (lib/mel-categories.js)`);
    if (i.erreur) throw new Error(`modèle ${m.id} : ${i.erreur}`);
    new RegExp(m.motif); // illisible ⇒ erreur au chargement, pas en silence à la première question
    vus.add(m.id);
    return { id: m.id, departement, epci, origine: m.origine, question: m.question, motif: m.motif, reponse: m.reponse, categorie: c.categorie, icone: i.icone };
  });
}

let cache = null;
export function modeles() {
  cache ??= lireModeles(JSON.parse(readFileSync(new URL('../data/mel-modeles.json', import.meta.url), 'utf8')));
  return cache;
}

// Modèles d’un territoire : son SIREN, ou le département d’une de ses communes.
export function modelesPour({ siren, departements }, liste = modeles()) {
  const deps = new Set((departements ?? []).map((d) => String(d).trim()));
  return liste.filter((m) => (m.epci !== null ? m.epci === siren : deps.has(m.departement)));
}
