// Transmission d’un signalement à l’intercommunalité (T25, décision 0056).
//
// La mairie juge qu’un signalement relève de l’intercommunalité : un e-mail
// part à l’adresse que celle-ci a indiquée. L’e-mail porte le lieu, la
// catégorie, la description, la date, la position et la photo EN PIÈCE JOINTE ;
// il ne porte ni le contact de l’habitant ni son jeton de suivi. On envoie
// d’abord, on marque ensuite : un envoi en échec ne laisse aucune trace de
// « transmis ».

const texte = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const EXTENSION = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export const reponseParDefaut = (nomTerritoire) => `Votre signalement relève de ${nomTerritoire} : nous le lui avons transmis.`;

export function lireTransmission(b = {}) {
  if (b.message !== undefined && b.message !== null && typeof b.message !== 'string') return { erreur: 'message : texte attendu' };
  if (typeof b.message === 'string' && b.message.trim().length > 2000) return { erreur: 'message : 2 000 caractères au plus' };
  if (typeof b.reponse === 'string' && b.reponse.trim().length > 2000) return { erreur: 'réponse : 2 000 caractères au plus' };
  return { donnees: { message: texte(b.message, 2000), reponse: texte(b.reponse, 2000), confirmer: b.confirmer === true } };
}

const dateParis = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(d);

// Le contenu de l’e-mail : aucune donnée de l’habitant (contact, jeton).
export function messageTransmission(s, { message } = {}) {
  const position = s.latitude !== null && s.latitude !== undefined;
  const lignes = [
    `La mairie de ${s.commune} vous transmet un signalement d’un habitant, qui relève selon elle de ${s.territoire}.`,
    '',
    `Commune : ${s.commune}`,
    `Catégorie : ${s.categorie}`,
    `Date du signalement : ${dateParis(new Date(s.cree_le))}`,
    `Description : ${s.description || 'aucune'}`,
    position ? `Position : ${s.latitude}, ${s.longitude}` : 'Position : non indiquée',
    ...(position ? [`Carte : https://www.geoportail.gouv.fr/carte?c=${s.longitude},${s.latitude}&z=18&permalink=yes`] : []),
    s.photo ? 'Photo : en pièce jointe.' : 'Photo : aucune',
    ...(message ? ['', `Message de la mairie : ${message}`] : []),
    '',
    'Les coordonnées de l’habitant ne vous sont pas transmises : l’habitant est tenu informé par la mairie.',
    `Pour toute question : la mairie de ${s.commune}${s.email_mairie ? ` (${s.email_mairie})` : ''}${s.telephone_mairie ? `, ${s.telephone_mairie}` : ''}.`,
  ];
  return { sujet: `Signalement transmis par la mairie de ${s.commune} : ${s.categorie}`, texte: lignes.join('\n') };
}

export const nomPiece = (s) => `signalement-${String(s.cree_le instanceof Date ? s.cree_le.toISOString() : s.cree_le).slice(0, 10)}.${EXTENSION[s.type_photo] ?? 'bin'}`;
