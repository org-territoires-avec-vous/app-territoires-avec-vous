// Carte des signalements (décision 0040), comme MAT : un point par signalement
// localisé, coloré selon son statut, avec une légende en toutes lettres (la
// couleur n’est jamais la seule information : chaque point s’ouvre sur sa
// catégorie, son statut et sa date).
//
// Leaflet est auto-hébergé (vendor/leaflet, licence BSD-2) et chargé à la
// demande ; le fond est le Plan IGN (Géoplateforme), pas OpenStreetMap.
// Partagé par l’application (écrans Signaler, Carburants, Bus et trains) et la console de la commune.
const TUILES = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/png&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';
const ATTRIBUTION = '© <a href="https://www.ign.fr/">IGN</a> – Géoplateforme';

// Couleurs foncées : contraste ≥ 3:1 sur le fond de carte (RGAA 3.3), bord blanc.
export const STATUTS_CARTE = {
  recu: { libelle: 'Reçu', couleur: '#b45309' },
  en_cours: { libelle: 'En cours', couleur: '#1d4ed8' },
  resolu: { libelle: 'Résolu', couleur: '#047857' },
  rejete: { libelle: 'Rejeté', couleur: '#57534e' },
};

let chargement = null;
export function chargerLeaflet() {
  if (globalThis.L) return Promise.resolve(globalThis.L);
  chargement ??= new Promise((ok, ko) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = new URL('vendor/leaflet/leaflet.css', import.meta.url).href;
    document.head.append(css);
    const s = document.createElement('script');
    s.src = new URL('vendor/leaflet/leaflet.js', import.meta.url).href;
    s.onload = () => (globalThis.L ? ok(globalThis.L) : ko(new Error('Leaflet absent')));
    s.onerror = () => { chargement = null; ko(new Error('Leaflet injoignable')); };
    document.head.append(s);
  });
  return chargement;
}

const dateCourte = (d) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'Europe/Paris' }).format(new Date(`${String(d).slice(0, 10)}T12:00:00Z`));
const texte = (t) => { const e = document.createElement('span'); e.textContent = t; return e.innerHTML; };

// Légende : texte et pastille, avec le nombre de points de chaque statut.
export function legende(points) {
  const ul = document.createElement('ul');
  ul.className = 'legende-carte';
  for (const [cle, s] of Object.entries(STATUTS_CARTE)) {
    const n = points.filter((p) => p.statut === cle).length;
    if (!n) continue;
    const li = document.createElement('li');
    const pastille = document.createElement('span');
    pastille.className = 'pastille-carte'; pastille.style.background = s.couleur; pastille.setAttribute('aria-hidden', 'true');
    li.append(pastille, `${s.libelle} : ${n}`);
    ul.append(li);
  }
  return ul;
}

// Dessine la carte dans `conteneur` (un élément vide, de hauteur fixée en CSS).
// Rend false sans rien dessiner s’il n’y a aucun point localisé.
export async function dessinerCarte(conteneur, points) {
  const localises = points.filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude));
  if (!localises.length) return false;
  const L = await chargerLeaflet();
  const carte = L.map(conteneur, { scrollWheelZoom: false });
  L.tileLayer(TUILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(carte);
  const groupe = L.featureGroup();
  for (const p of localises) {
    const s = STATUTS_CARTE[p.statut] ?? STATUTS_CARTE.recu;
    L.circleMarker([p.latitude, p.longitude], { radius: 9, color: '#ffffff', weight: 2, fillColor: s.couleur, fillOpacity: 0.95 })
      .bindPopup(`<strong>${texte(p.categorie ?? 'Signalement')}</strong><br>${texte(s.libelle)} · ${texte(dateCourte(p.cree_le))}`)
      .addTo(groupe);
  }
  groupe.addTo(carte);
  carte.fitBounds(groupe.getBounds(), { padding: [24, 24], maxZoom: 16 });
  return true;
}

// Carte des stations-service (écran Carburants, porteur, 13 décembre 2026) :
// une étiquette par station avec le prix du carburant choisi, le point de
// recherche (mairie ou « vous »), et une bulle par station : nom, prix, âge du
// relevé, distance. La liste reste l’information complète ; la carte la
// double. `vues` : [{ station, prix, maj, libelle }] ; `centre` : { latitude,
// longitude, libelle } ou null. Rend la carte Leaflet (à retirer par
// .remove() avant de redessiner), ou null sans station localisée.
export async function dessinerCarteStations(conteneur, vues, centre) {
  const situees = vues.filter((v) => Number.isFinite(v.station.latitude) && Number.isFinite(v.station.longitude));
  if (!situees.length) return null;
  const L = await chargerLeaflet();
  const carte = L.map(conteneur, { scrollWheelZoom: false });
  L.tileLayer(TUILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(carte);
  const groupe = L.featureGroup();
  for (const v of situees) {
    const icone = L.divIcon({ className: 'etiquette-prix', html: texte(v.etiquette), iconSize: null, iconAnchor: null });
    L.marker([v.station.latitude, v.station.longitude], { icon: icone, title: v.titre, alt: v.titre, keyboard: true })
      .bindPopup(`<strong>${texte(v.titre)}</strong><br>${texte(v.detail)}`)
      .addTo(groupe);
  }
  if (centre && Number.isFinite(centre.latitude) && Number.isFinite(centre.longitude)) {
    L.circleMarker([centre.latitude, centre.longitude], { radius: 8, color: '#ffffff', weight: 3, fillColor: '#1d4ed8', fillOpacity: 1 })
      .bindPopup(texte(centre.libelle)).addTo(groupe);
  }
  groupe.addTo(carte);
  carte.fitBounds(groupe.getBounds(), { padding: [32, 32], maxZoom: 15 });
  return carte;
}
