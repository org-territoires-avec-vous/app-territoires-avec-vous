// Carburants (T29, décision 0058) : ce qu’une station affiche, calculé ici
// (navigateur et tests), à partir des prix datés carburant par carburant.
//
// Règles reprises de MAT (ADR-0031, 0033, 0047) :
//   • l’âge d’un relevé se compte en DATES de calendrier de Paris, jamais en
//     durée (un relevé d’hier 23 h est « d’hier », pas « du jour ») ;
//   • une station n’affiche que son relevé le PLUS RÉCENT : un carburant
//     déclaré un jour plus tôt que les autres est écarté, et NOMMÉ ;
//   • l’âge s’écrit en toutes lettres.
// L’âge est recalculé à l’affichage : des prix lus hors ligne, depuis le
// téléphone, gardent un âge juste.
import { ecartJours } from './essentiel.js';

export const LIBELLES = { gazole: 'Gazole', e10: 'SP95-E10', sp95: 'SP95', sp98: 'SP98', e85: 'E85', gplc: 'GPL' };
export const ORDRE = ['gazole', 'e10', 'sp95', 'sp98', 'e85', 'gplc'];

const PARIS = new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const HEURE = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' });
const JOUR_MOIS = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit' });

export const jourParis = (instant) => PARIS.format(new Date(instant));

// 0 = aujourd’hui, 1 = hier… (jamais négatif : une horloge en avance n’invente pas un relevé de demain).
export function ageJours(maj, maintenant = new Date()) {
  return Math.max(0, ecartJours(jourParis(maj), jourParis(maintenant)));
}

export function libelleAge(age) {
  if (age === 0) return 'Relevé du jour';
  if (age === 1) return 'Relevé d’hier';
  return `Relevé il y a ${age} jours`;
}

// « 12/12 à 8 h 14 »
export function releveFr(maj) {
  const [h, m] = HEURE.format(new Date(maj)).split(':');
  return `${JOUR_MOIS.format(new Date(maj))} à ${Number(h)} h ${m}`;
}
export const jourMoisFr = (maj) => JOUR_MOIS.format(new Date(maj));
export const prixFr = (p) => `${p.toFixed(3).replace('.', ',')} €`;
export const distanceFr = (d) => `${d.toFixed(1).replace('.', ',')} km`;
// Le nom saisi par l’intercommunalité, sinon l’enseigne d’OpenStreetMap
// (lue par l’identifiant du flux, jamais devinée), sinon ce que dit la source.
export const nomStation = (s) => s.nom ?? (s.enseigne ? `${s.enseigne} — ${s.ville}` : `Station — ${s.adresse}, ${s.ville}`);

// Ce que la station affiche pour ce carburant : 'ok' (prix et date), 'ecarte'
// (déclaré plus tôt que son relevé le plus récent), 'absent' (non vendu ou non déclaré).
export function affichage(station, carburant) {
  const c = station.prix.find((x) => x.carburant === carburant);
  if (!c) return { etat: 'absent' };
  const jours = station.prix.map((x) => jourParis(x.maj)).sort();
  const recent = jours[jours.length - 1];
  if (jourParis(c.maj) < recent) return { etat: 'ecarte', maj: c.maj };
  return { etat: 'ok', prix: c.prix, maj: c.maj };
}

// Teinte de la carte selon l’âge du relevé, comme MAT (.fuel-card--tiede /
// --froid) : rien le jour même, gris clair à 1-2 jours, gris soutenu au-delà.
// Le texte dit l’âge en toutes lettres : la teinte n’est qu’un rappel (RGAA 1.1).
export function fraicheur(age) {
  if (age === 0) return '';
  return age <= 2 ? 'tiede' : 'froid';
}

// Classement, comme MAT (_carburantOrdonner) : relevé le plus RÉCENT d’abord
// (âge en jours de calendrier) — un prix ancien ne passe jamais devant un prix
// du jour ; puis, à âge égal, par prix (puis distance) ou par distance (puis
// prix). Une station sans distance n’est pas classée par distance : elle est
// rangée à part, et son absence du classement est dite par l’écran.
export function ordonner(stations, carburant, tri = 'prix', maintenant = new Date()) {
  const vues = stations.map((s) => ({ station: s, ...affichage(s, carburant) }));
  const ok = vues.filter((v) => v.etat === 'ok').map((v) => ({ ...v, age: ageJours(v.maj, maintenant) }));
  const dist = (v) => v.station.distance_km;
  const parAge = (a, b) => a.age - b.age;
  const parPrix = (a, b) => a.prix - b.prix;
  const parDistance = (a, b) => dist(a) - dist(b);
  const situees = ok.filter((v) => dist(v) !== null)
    .sort((a, b) => parAge(a, b) || (tri === 'distance' ? parDistance(a, b) || parPrix(a, b) : parPrix(a, b) || parDistance(a, b)));
  const sansPosition = ok.filter((v) => dist(v) === null).sort((a, b) => parAge(a, b) || parPrix(a, b));
  return {
    classees: situees,
    sansPosition,
    ecartees: vues.filter((v) => v.etat === 'ecarte'),
    absentes: vues.filter((v) => v.etat === 'absent').length,
  };
}
