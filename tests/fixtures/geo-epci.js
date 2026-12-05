// Réponses de geo.api.gouv.fr enregistrées pour un EPCI FICTIF (SIREN 99900060x,
// codes INSEE 996xx) : même forme que l’API (champs nom, code, codesPostaux,
// population, mairie en GeoJSON [longitude, latitude], codeDepartement).
// geo.api.gouv.fr n’est pas joignable depuis l’environnement de développement :
// l’appel réel est vérifié en recette.
export const SIREN_FICTIF = '999000601';

export const EPCI = { nom: 'CC fictive du Val', code: SIREN_FICTIF };

export const COMMUNES = [
  { nom: 'Mézières-fictive-lez-Val', code: '99601', codesPostaux: ['99370'], population: 1102,
    mairie: { type: 'Point', coordinates: [1.8012, 47.8121] }, codeDepartement: '99' },
  { nom: 'Rozières-fictive', code: '99602', codesPostaux: ['99130'], population: 98,
    mairie: { type: 'Point', coordinates: [1.6234, 47.9502] }, codeDepartement: '99' },
  // Sans mairie connue : coordonnées NULL, jamais le centre géométrique.
  { nom: 'Saint-Œuf-fictif', code: '99603', codesPostaux: ['99130', '99131'], population: 6420,
    centre: { type: 'Point', coordinates: [1.7, 47.8] }, codeDepartement: '99' },
];

// Faux fetch : sert ces réponses aux URL attendues, 404 sinon.
export function fauxFetch(reponses = { epci: EPCI, communes: COMMUNES }, journal = []) {
  return async (url) => {
    journal.push(url);
    const u = new URL(url);
    const corps = u.pathname === `/epcis/${SIREN_FICTIF}` ? reponses.epci
      : u.pathname === `/epcis/${SIREN_FICTIF}/communes` ? reponses.communes : null;
    return corps === null
      ? new Response('introuvable', { status: 404 })
      : new Response(JSON.stringify(corps), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}
