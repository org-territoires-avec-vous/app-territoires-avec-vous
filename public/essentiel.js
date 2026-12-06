// L’essentiel de l’accueil (décision 0031) : logique pure, sans DOM, partagée
// par la page (coquille.js) et par les tests unitaires (tests/essentiel.test.js).
//
// Reprise de MAT (js/mat-ambiance.js, js/mat-utils.js), rendue générique :
// rien de propre à une commune, toutes les heures lues à Paris.
// ⚠️ Aucune assertion « regard en arrière » dans les regex (Safari < 16.4, ADR-0055 de MAT).

const PARIS = 'Europe/Paris';

// Date et heure de Paris, quel que soit le fuseau du téléphone.
export function heureDeParis(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: PARIS, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const jour = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[p.weekday];
  return { date: `${p.year}-${p.month}-${p.day}`, annee: Number(p.year), mois: Number(p.month), jourDuMois: Number(p.day), jour, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

const enMinutes = (hhmm) => (typeof hhmm === 'string' && /^\d{2}:\d{2}$/.test(hhmm) ? Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) : null);

// ── Météo vivante ──────────────────────────────────────────────
// Familles visuelles à partir des codes WMO d’Open-Meteo ; '' = rien à dessiner.
export function familleMeteo(code) {
  if (code === null || code === undefined) return '';
  const c = Number(code);
  if (c >= 95) return 'orage';
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'neige';
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return 'pluie';
  if (c === 45 || c === 48) return 'brouillard';
  if (c === 3) return 'couvert';
  if (c === 2) return 'nuages';
  return '';
}

// Moment de la journée : ± 40 min autour du lever ou du coucher = aube ou
// crépuscule. '' (indéterminé) se distingue de 'jour' : sans lever ni coucher
// fiables, on ne dessine ni soleil ni étoiles plutôt que le mauvais effet.
export function momentDuJour(minutes, lever, coucher) {
  const l = enMinutes(lever); const c = enMinutes(coucher);
  if (l === null || c === null || c <= l) return '';
  if (Math.abs(minutes - l) <= 40) return 'aube';
  if (Math.abs(minutes - c) <= 40) return 'crepuscule';
  if (minutes < l || minutes > c) return 'nuit';
  return 'jour';
}

// Dimanche de Pâques (algorithme de Meeus, calendrier grégorien) → « AAAA-MM-JJ ».
export function paques(annee) {
  const a = annee % 19; const b = Math.floor(annee / 100); const c = annee % 100;
  const d = Math.floor(b / 4); const e = b % 4; const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3); const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4); const k = c % 4; const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mois = Math.floor((h + l - 7 * m + 114) / 31); const jour = ((h + l - 7 * m + 114) % 31) + 1;
  return `${annee}-${String(mois).padStart(2, '0')}-${String(jour).padStart(2, '0')}`;
}

// Écart en jours de CALENDRIER entre deux dates « AAAA-MM-JJ » (jamais une durée : ADR-0031 de MAT).
export function ecartJours(de, a) {
  const j = (s) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
  return Math.round((j(a) - j(de)) / 86_400_000);
}

// Calendrier festif national (aucune date propre à une commune). Les fêtes sur
// leur durée ; les saisons sur 3 jours, pour annoncer un début. Les périodes se
// cumulent ; `feteLocale` : un événement de l’agenda de la commune a lieu aujourd’hui.
export function fetes(p, { feteLocale = false } = {}) {
  const { annee, mois: m, jourDuMois: d } = p;
  const out = [];
  const ecartPaques = ecartJours(paques(annee), p.date);
  if (ecartPaques >= -1 && ecartPaques <= 1) out.push('paques'); // samedi → lundi
  if (m === 3 && d >= 20 && d <= 22) out.push('printemps');
  if (m === 6 && d >= 21 && d <= 23) out.push('ete');
  if (m === 9 && d >= 23 && d <= 25) out.push('automne');
  if (m === 12 && d >= 21 && d <= 23) out.push('hiver');
  if (m === 12 && d >= 15 && d <= 30) out.push('noel');
  if ((m === 12 && d === 31) || (m === 1 && d <= 2)) out.push('nouvel-an');
  if (m === 7 && (d === 13 || d === 14)) out.push('quatorze-juillet');
  if (m === 6 && d === 21) out.push('musique');
  if (m === 10 && d >= 29) out.push('halloween');
  if (feteLocale) out.push('fete-locale');
  return out;
}

// Décors compatibles avec la nuit (fêtes du soir, lumière) ; les autres
// (pétales, feuilles, œufs) cèdent la place aux étoiles.
const NOCTURNES = new Set(['noel', 'nouvel-an', 'quatorze-juillet', 'halloween', 'hiver', 'musique', 'fete-locale']);

// Composition de l’ambiance : la météo réelle se cumule avec les fêtes ; soleil
// et étoiles s’effacent sous la pluie, la neige, l’orage, le brouillard ou le couvert.
export function ambiance({ code, minutes, lever, coucher, fetesDuJour }) {
  const famille = familleMeteo(code);
  const moment = momentDuJour(minutes, lever, coucher);
  const c = code === null || code === undefined ? null : Number(code);
  let ciel = '';
  if (c === 0 || c === 1) ciel = moment === 'nuit' ? 'etoiles' : moment === 'jour' ? 'soleil' : (moment ? 'etoiles-pales' : '');
  const nuit = moment === 'nuit' || moment === 'crepuscule' || moment === 'aube';
  const decors = fetesDuJour.filter((f) => !nuit || NOCTURNES.has(f));
  return { famille, moment, effets: [ciel, famille, ...decors].filter(Boolean) };
}

// ── Mairie ouverte ou fermée, à l’heure de Paris ───────────────
const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
export const numeroJour = (nom) => {
  const n = JOURS.indexOf(String(nom ?? '').trim().toLowerCase());
  return n < 0 ? null : n + 1;
};

// `horaires` : ceux de la fiche ([{ du, au, plages: [{ debut, fin }] }]).
// Rend null si les horaires sont absents ou illisibles (⇒ « indisponible »).
export function etatMairie(horaires, p) {
  if (!Array.isArray(horaires) || !horaires.length) return null;
  const plagesDuJour = (jour) => horaires.flatMap((h) => {
    const du = numeroJour(h.du); const au = numeroJour(h.au ?? h.du);
    if (du === null || au === null) return [];
    const dedans = du <= au ? jour >= du && jour <= au : jour >= du || jour <= au;
    return dedans ? (h.plages ?? []) : [];
  }).map((x) => ({ debut: x.debut, fin: x.fin, d: enMinutes(x.debut), f: enMinutes(x.fin) }))
    .filter((x) => x.d !== null && x.f !== null && x.f > x.d).sort((a, b) => a.d - b.d);
  const lisibles = horaires.some((h) => numeroJour(h.du) !== null);
  if (!lisibles) return null;
  const aujourdhui = plagesDuJour(p.jour);
  const enCours = aujourdhui.find((x) => p.minutes >= x.d && p.minutes < x.f);
  if (enCours) return { ouverte: true, jusqua: enCours.fin };
  const plusTard = aujourdhui.find((x) => x.d > p.minutes);
  if (plusTard) return { ouverte: false, prochaine: { jour: 'aujourd’hui', heure: plusTard.debut } };
  for (let i = 1; i <= 7; i++) {
    const jour = ((p.jour - 1 + i) % 7) + 1;
    const [premiere] = plagesDuJour(jour);
    if (premiere) return { ouverte: false, prochaine: { jour: i === 1 ? 'demain' : JOURS[jour - 1], heure: premiere.debut } };
  }
  return { ouverte: false, prochaine: null };
}

// « Aujourd’hui », « Demain », « Dans N jours » : dates de calendrier à Paris.
export function libelleJours(debutIso, maintenant = new Date()) {
  const n = ecartJours(heureDeParis(maintenant).date, heureDeParis(new Date(debutIso)).date);
  if (n <= 0) return 'Aujourd’hui';
  if (n === 1) return 'Demain';
  return `Dans ${n} jours`;
}

// Espaces insécables : « 09 h 00 » ne se coupe pas en fin de ligne.
export const heureFr = (hhmm) => hhmm.replace(':', ' h ');

// Pictogramme de la carte Météo (décoratif : la carte dit le temps en toutes lettres).
export function pictoMeteo(code, moment) {
  const f = familleMeteo(code);
  if (code === null || code === undefined) return '🌡️';
  return { orage: '⛈️', neige: '🌨️', pluie: '🌧️', brouillard: '🌫️', couvert: '☁️', nuages: '⛅' }[f] ?? (moment === 'nuit' ? '🌙' : '☀️');
}

// ── Numéros d’urgence nationaux ────────────────────────────────
// Identiques dans toute la France : aucun numéro local ici (le téléphone de la
// mairie vient de sa fiche). Gratuits sauf mention.
// Fenêtre « Urgences » au format de MAT (décision 0046) : quatre numéros
// d’urgence en tuiles, puis les lignes d’aide. Numéros nationaux seulement :
// ce qui est propre à une commune vient de la base, jamais d’ici.
export const URGENCES = [
  { numero: '15', groupe: 'urgence', picto: '🚑', court: 'SAMU', libelle: 'SAMU — urgence médicale', couleur: '#dc2626' },
  { numero: '17', groupe: 'urgence', picto: '👮', court: 'Police', libelle: 'Police ou gendarmerie', couleur: '#1d4ed8' },
  { numero: '18', groupe: 'urgence', picto: '🔥', court: 'Pompiers', libelle: 'Pompiers', couleur: '#c2410c' },
  { numero: '112', groupe: 'urgence', picto: '🆘', court: 'Européen', libelle: 'Numéro d’urgence européen', couleur: '#7c3aed' },
  { numero: '3114', groupe: 'aide', picto: '🧠', court: 'Prévention suicide', libelle: 'Prévention du suicide', couleur: '#7c3aed' },
  { numero: '3919', groupe: 'aide', picto: '💜', court: 'Violences femmes', libelle: 'Violences faites aux femmes', couleur: '#be185d' },
  { numero: '119', groupe: 'aide', picto: '🧒', court: 'Enfance en danger', libelle: 'Enfance en danger', couleur: '#0369a1' },
  { numero: '3977', groupe: 'aide', picto: '👴', court: 'Maltraitance âgés', libelle: 'Maltraitance des personnes âgées ou handicapées', couleur: '#b45309' },
  { numero: '114', groupe: 'aide', picto: '🤟', court: 'Urgence par SMS', libelle: 'Urgence par SMS (personnes sourdes, malentendantes ou ne pouvant pas parler)', couleur: '#166534' },
  { numero: '115', groupe: 'aide', picto: '🏠', court: 'Hébergement d’urgence', libelle: 'Hébergement d’urgence (SAMU social)', couleur: '#dc2626' },
  { numero: '3237', groupe: 'sante', picto: '💊', court: 'Pharmacie de garde', libelle: 'Service payant', couleur: null },
  { numero: '0800473333', groupe: 'service', picto: '🔥', court: 'Gaz — urgence fuite (GRDF)', libelle: '0800 47 33 33', couleur: '#dc2626' },
];
