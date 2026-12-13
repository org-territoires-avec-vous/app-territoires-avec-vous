// Bus et trains (T30, décision 0061) : ce que l’écran et la carte de l’accueil
// affichent, calculé ici (navigateur et tests) à partir des départs datés
// renvoyés par l’API — jour de Paris (AAAA-MM-JJ) et heure (HH:MM).
//
// Repris de MAT (js/mat-widgets.js) : « dans N min » à 30 minutes ou moins,
// sinon l’heure ; planning sur 7 jours, arrêt par arrêt, une ligne par
// direction. Les jours se comptent en dates de calendrier (ADR-0031 de MAT).

const minutes = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const avant = (a, b) => a.jour < b.jour || (a.jour === b.jour && a.heure < b.heure);
const direction = (d) => `${d.ligne ?? ''}|${d.destination ?? ''}`;

// Les départs à venir d’un arrêt, à partir de « maintenant » (jour et heure de Paris).
export function aVenir(departs, maintenant) {
  return departs.filter((d) => d.jour > maintenant.date || (d.jour === maintenant.date && d.heure >= maintenant.heure))
    .sort((a, b) => (avant(a, b) ? -1 : avant(b, a) ? 1 : 0));
}

// Le prochain départ de chaque direction d’un arrêt, dans l’ordre de passage.
export function prochainsParDirection(departs, maintenant) {
  const vus = new Map();
  for (const d of aVenir(departs, maintenant)) if (!vus.has(direction(d))) vus.set(direction(d), d);
  return [...vus.values()];
}

// Le tout prochain départ, tous arrêts confondus (carte de l’accueil).
export function toutProchain(arrets, maintenant) {
  let mieux = null;
  for (const a of arrets) {
    const [d] = aVenir(a.departs, maintenant);
    if (d && (!mieux || avant(d, mieux.depart))) mieux = { arret: a, depart: d };
  }
  return mieux;
}

const JOUR_LONG = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const ecart = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

// « 14:20 », « dans 12 min » (aujourd’hui, 30 min au plus), « demain 06:44 », « lundi 15 décembre, 06:44 ».
export function quand(d, maintenant) {
  const n = ecart(maintenant.date, d.jour);
  if (n === 0) {
    const m = minutes(d.heure) - minutes(maintenant.heure);
    return m <= 30 ? (m <= 0 ? 'maintenant' : `dans ${m} min`) : d.heure;
  }
  if (n === 1) return `demain ${d.heure}`;
  return `${JOUR_LONG.format(new Date(`${d.jour}T12:00:00Z`))}, ${d.heure}`;
}

export const jourLong = (jour) => JOUR_LONG.format(new Date(`${jour}T12:00:00Z`));
export function libelleJour(jour, aujourdhui) {
  const n = ecart(aujourdhui, jour);
  if (n === 0) return `Aujourd’hui — ${jourLong(jour)}`;
  if (n === 1) return `Demain — ${jourLong(jour)}`;
  return jourLong(jour);
}

// Les 7 jours du planning, à partir d’aujourd’hui.
export function semaine(aujourdhui) {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${aujourdhui}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}

// Le planning d’un arrêt pour un jour : une entrée par direction, ses heures
// dans l’ordre (comme MAT : « → Orléans  06:44 · 14:20 »).
export function planning(departs, jour) {
  const parDirection = new Map();
  for (const d of departs.filter((x) => x.jour === jour).sort((a, b) => (a.heure < b.heure ? -1 : 1))) {
    const k = direction(d);
    if (!parDirection.has(k)) parDirection.set(k, { ligne: d.ligne, destination: d.destination, train: d.train, heures: [] });
    parDirection.get(k).heures.push(d.heure);
  }
  return [...parDirection.values()].sort((a, b) => (a.heures[0] < b.heures[0] ? -1 : 1));
}

// « Car 8 » ou « Train K16 » ; un train sans numéro de ligne : « Train ».
export const libelleLigne = (d) => `${d.train ? 'Train' : 'Car'}${d.ligne ? ` ${d.ligne}` : ''}`;
