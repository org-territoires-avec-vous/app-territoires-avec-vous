// Enregistrements du flux « prix des carburants en France — flux instantané
// v2 » (data.economie.gouv.fr, export JSON), à la forme publiée du jeu de
// données, avec des valeurs fictives (département 99, inexistant).
//
// ⛔ AUCUN champ d’enseigne, de marque ni de nom commercial : le vrai flux
// n’en a pas. MAT a eu des tests verts sur un champ `ensigne` inventé pendant
// que la production n’affichait rien (ADR-0047 de MAT). L’hôte de la source
// n’est pas joignable depuis l’environnement de développement : la forme est
// celle de la documentation du jeu de données, à revérifier sur le vrai flux
// en recette (première lecture de la tâche).
//
// `quand(n)` : un instant ISO à n minutes de `maintenant`.
const commun = (id, lat, lon, cp, adresse, ville, prix, dep = '99') => ({
  id: Number(id),
  latitude: lat === null ? null : String(Math.round(lat * 100000)),
  longitude: lon === null ? null : String(Math.round(lon * 100000)),
  cp,
  pop: 'R',
  adresse,
  ville,
  horaires: null,
  services: null,
  geom: lat === null ? null : { lon, lat },
  departement: 'Essai',
  code_departement: dep,
  region: 'Essai',
  code_region: '99',
  horaires_automate_24_24: 'Non',
  services_service: ['Boutique alimentaire'],
  carburants_disponibles: Object.keys(prix).map((c) => ({ gazole: 'Gazole', e10: 'E10', sp95: 'SP95', sp98: 'SP98', e85: 'E85', gplc: 'GPLc' }[c])),
  carburants_indisponibles: null,
  gazole_maj: null, gazole_prix: null, sp95_maj: null, sp95_prix: null, e85_maj: null, e85_prix: null,
  gplc_maj: null, gplc_prix: null, e10_maj: null, e10_prix: null, sp98_maj: null, sp98_prix: null,
  ...Object.fromEntries(Object.entries(prix).flatMap(([c, [p, maj]]) => [[`${c}_prix`, p], [`${c}_maj`, maj]])),
});

export function flux(quand) {
  return [
    // À 1,3 km de la mairie A : gazole et E10 du jour.
    commun('99100001', 47.81, 1.71, '99100', '1 route fictive', 'VILLE FICTIVE A', { gazole: [1.789, quand(-60)], e10: [1.749, quand(-60)] }),
    // Moins cher, relevé plus ancien : deux carburants le même jour.
    commun('99100002', 47.83, 1.74, '99100', '2 avenue fictive', 'VILLE FICTIVE A', { gazole: [1.759, quand(-26 * 60)], sp98: [1.899, quand(-26 * 60)] }),
    // Le gazole n’a pas été réévalué depuis trois jours, l’E10 l’a été ce matin : gazole écarté.
    commun('99100003', 47.86, 1.68, '99110', '3 rue fictive', 'VILLE FICTIVE C', { gazole: [1.699, quand(-3 * 24 * 60)], e10: [1.729, quand(-30)] }),
    // Sans position : code postal de la commune A.
    commun('99100004', null, null, '99100', '4 chemin fictif', 'VILLE FICTIVE A', { gazole: [1.801, quand(-90)] }),
    // Hors du rayon (≈ 98 km).
    commun('99100005', 48.5, 2.5, '99200', '5 quai fictif', 'VILLE FICTIVE LOIN', { gazole: [1.6, quand(-60)] }),
    // Illisibles ou d’un autre département : jamais écrits.
    { ...commun('99100006', 47.8, 1.7, '99100', 'x', 'y', { gazole: [1.7, quand(-60)] }), id: 'pas-un-id' },
    commun('99100007', 47.8, 1.7, '99100', '7 rue sans date', 'VILLE FICTIVE A', { gazole: [1.7, null] }),
    commun('98100008', 47.8, 1.7, '98100', '8 rue voisine', 'AILLEURS', { gazole: [1.5, quand(-60)] }, '98'),
  ];
}
