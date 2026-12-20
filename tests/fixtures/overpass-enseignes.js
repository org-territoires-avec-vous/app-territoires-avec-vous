// Réponse du service Overpass (OpenStreetMap) à la requête des enseignes
// (`out tags` : étiquettes seules, sans géométrie), à la forme documentée de
// l’API, avec des valeurs fictives reliées aux stations de carburants-flux.js
// par leur identifiant officiel (`ref:FR:prix-carburants`). L’hôte n’est pas
// joignable depuis l’environnement de développement : la forme se revérifie à
// la première lecture en recette.
export const overpass = () => ({
  version: 0.6,
  generator: 'Overpass API',
  osm3s: { timestamp_osm_base: '2026-12-13T08:00:00Z', timestamp_areas_base: '2026-12-13T07:00:00Z', copyright: 'The data included in this document is from www.openstreetmap.org. The data is made available under ODbL.' },
  elements: [
    // Une station, une marque.
    { type: 'node', id: 1001, tags: { amenity: 'fuel', brand: 'E.Leclerc', name: 'Station E.Leclerc', 'ref:FR:prix-carburants': '99100001' } },
    // Le point et le contour de la même station : même marque, gardée.
    { type: 'node', id: 1002, tags: { amenity: 'fuel', brand: 'TotalEnergies', 'ref:FR:prix-carburants': '99100002' } },
    { type: 'way', id: 2002, tags: { amenity: 'fuel', brand: '  TotalEnergies ', 'ref:FR:prix-carburants': '99100002' } },
    // Deux objets, deux marques : aucune (jamais un choix au hasard).
    { type: 'node', id: 1003, tags: { amenity: 'fuel', brand: 'Esso', 'ref:FR:prix-carburants': '99100003' } },
    { type: 'node', id: 1013, tags: { amenity: 'fuel', brand: 'Avia', 'ref:FR:prix-carburants': '99100003' } },
    // Un nom sans marque : ce n’est pas une enseigne.
    { type: 'node', id: 1004, tags: { amenity: 'fuel', name: 'Garage du Centre', 'ref:FR:prix-carburants': '99100004' } },
    // Deux identifiants sur un objet (deux pistes déclarées à part).
    { type: 'way', id: 2005, tags: { amenity: 'fuel', brand: 'Intermarché', 'ref:FR:prix-carburants': '99100005;99100007' } },
    // Identifiant illisible : ignoré.
    { type: 'node', id: 1099, tags: { amenity: 'fuel', brand: 'Inventée', 'ref:FR:prix-carburants': 'abc' } },
  ],
});
