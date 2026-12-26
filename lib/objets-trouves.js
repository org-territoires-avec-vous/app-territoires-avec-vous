// Objets trouvés (décision 0091) : saisie de la mairie. Aucune donnée
// personnelle n’est demandée ; une date à venir est une erreur de saisie.
import { dateParis, dateValide } from './marches.js';

export function lireObjet(b = {}, aujourdhui = dateParis()) {
  const texte = (v) => (typeof v === 'string' ? v.trim() : '');
  const nom = texte(b?.nom);
  if (!nom || nom.length > 120) return { erreur: 'objet : 1 à 120 caractères' };
  const lieu = texte(b.lieu) || null;
  if (lieu && lieu.length > 200) return { erreur: 'lieu : 200 caractères au plus' };
  if (!dateValide(b.trouve_le)) return { erreur: 'date : AAAA-MM-JJ' };
  if (b.trouve_le > aujourdhui) return { erreur: 'la date ne peut pas être à venir' };
  const rendu = b.rendu ?? false;
  if (typeof rendu !== 'boolean') return { erreur: 'rendu : oui ou non' };
  return { donnees: { nom, lieu, trouve_le: b.trouve_le, rendu } };
}
