// Boîte à idées (décision 0040, sur le modèle de MAT) : l’habitant dépose une
// idée sans compte, elle est visible tout de suite et se vote ; la mairie lui
// donne un statut et un commentaire, ou la masque.
export const CATEGORIES = {
  voirie: 'Voirie', environnement: 'Environnement', animations: 'Animations', services: 'Services',
  enfance: 'Enfance', application: 'L’application', autre: 'Autre',
};
// Pictogrammes de MAT, dans le même ordre.
export const ICONES = { voirie: '🛣️', environnement: '🌿', animations: '🎉', services: '🏫', enfance: '🧒', application: '📱', autre: '💡' };
export const STATUTS = { etude: 'En cours d’étude', retenue: 'Retenue', non_retenue: 'Non retenue' };

export function lireIdee(b = {}) {
  const texte = typeof b.texte === 'string' ? b.texte.trim() : '';
  if (texte.length < 5 || texte.length > 500) return { erreur: 'idée : entre 5 et 500 caractères' };
  if (!Object.hasOwn(CATEGORIES, b.categorie)) return { erreur: 'catégorie inconnue' };
  return { idee: { texte, categorie: b.categorie } };
}

export function lireSuiteIdee(b = {}) {
  if (b.statut !== null && b.statut !== undefined && !Object.hasOwn(STATUTS, b.statut)) return { erreur: 'statut inconnu' };
  const commentaire = typeof b.commentaire === 'string' && b.commentaire.trim() ? b.commentaire.trim() : null;
  if (commentaire && commentaire.length > 1000) return { erreur: 'commentaire : 1000 caractères au plus' };
  if (typeof b.masquee !== 'boolean') return { erreur: 'masquée : oui ou non' };
  return { suite: { statut: b.statut ?? null, commentaire, masquee: b.masquee } };
}
