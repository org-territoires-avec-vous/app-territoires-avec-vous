// Catégories de MEL (décision 0065), reprises de l’arbre de MAT
// (data/mel-tree.json) : même ordre, mêmes libellés, mêmes pictogrammes.
// « Autre question » n’est pas une catégorie : c’est le formulaire libre.
// La liste est fermée : la base la vérifie aussi (migration 0043).
export const CATEGORIES_MEL = Object.freeze([
  { id: 'urbanisme', libelle: 'Urbanisme & Construction', icone: '🏗️' },
  { id: 'urbanisme_demarches', libelle: 'Habitat & démarches', icone: '📋' },
  { id: 'enfance', libelle: 'Enfance & Jeunesse', icone: '🎒' },
  { id: 'administratif', libelle: 'Démarches Administratives', icone: '📋' },
  { id: 'dechets', libelle: 'Déchets & Propreté', icone: '♻️' },
  { id: 'numerique', libelle: 'Numérique & Internet', icone: '📡' },
  { id: 'divers', libelle: 'Services divers', icone: '❔' },
]);

const IDS = new Set(CATEGORIES_MEL.map((c) => c.id));

// Champ facultatif : absent ou vide ⇒ null (l’entrée répond, mais n’est pas
// rangée) ; inconnu ⇒ erreur.
export function lireCategorie(v) {
  if (v === undefined || v === null || v === '') return { categorie: null };
  return typeof v === 'string' && IDS.has(v) ? { categorie: v } : { erreur: 'catégorie inconnue' };
}

// Pictogramme d’une question : un emoji court, facultatif.
export function lireIcone(v) {
  if (v === undefined || v === null || v === '') return { icone: null };
  return typeof v === 'string' && v.trim().length <= 16 && !/[\w<>]/.test(v) ? { icone: v.trim() } : { erreur: 'pictogramme invalide' };
}
