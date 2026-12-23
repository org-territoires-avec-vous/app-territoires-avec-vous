// Bus et trains (T30, décision 0062) : ce que l’écran et la carte de l’accueil
// affichent, calculé ici (navigateur et tests) à partir des départs datés
// renvoyés par l’API — jour de Paris (AAAA-MM-JJ) et heure (HH:MM).
//
// Repris de MAT (js/mat-widgets.js) : « dans N min » à 30 minutes ou moins,
// sinon l’heure ; planning sur 7 jours, arrêt par arrêt, une ligne par
// direction. Les jours se comptent en dates de calendrier (ADR-0031 de MAT).

const minutes = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const avant = (a, b) => a.jour < b.jour || (a.jour === b.jour && a.heure < b.heure);
const direction = (d) => `${d.ligne ?? ''}|${d.destination ?? ''}`;

// Info trafic (décision 0063) : un départ peut porter retard_min (minutes,
// négatif = en avance) et etat (« supprime » : trajet supprimé ; « saute » :
// ne s’arrête pas à cet arrêt). Sans ces champs, l’horaire est théorique :
// on n’en dit rien de plus — jamais « à l’heure » faute d’information.
export const estSupprime = (d) => d.etat === 'supprime' || d.etat === 'saute';
const retard = (d) => (Number.isInteger(d.retard_min) && !estSupprime(d) ? d.retard_min : 0);
// Minutes depuis le début du jour du départ, retard compris (peut dépasser 24 h).
const minutesReelles = (d) => minutes(d.heure) + retard(d);
export const heureReelle = (d) => hhmm(((minutesReelles(d) % 1440) + 1440) % 1440);

// Les départs à venir d’un arrêt, à partir de « maintenant » (jour et heure de
// Paris) : un car en retard dont l’heure prévue est passée est encore à venir.
export function aVenir(departs, maintenant) {
  return departs.filter((d) => d.jour > maintenant.date || (d.jour === maintenant.date && minutesReelles(d) >= minutes(maintenant.heure)))
    .sort((a, b) => (avant(a, b) ? -1 : avant(b, a) ? 1 : 0));
}

// Le prochain départ de chaque direction d’un arrêt, dans l’ordre de passage.
// Un départ supprimé n’est pas « le prochain » : on donne le suivant, avec la
// liste des départs supprimés d’ici là (`supprimes`), pour le dire.
export function prochainsParDirection(departs, maintenant) {
  const vus = new Map(); const supprimes = new Map();
  for (const d of aVenir(departs, maintenant)) {
    const k = direction(d);
    if (vus.has(k)) continue;
    if (estSupprime(d)) { (supprimes.get(k) ?? supprimes.set(k, []).get(k)).push(d); continue; }
    vus.set(k, supprimes.has(k) ? { ...d, supprimes: supprimes.get(k) } : d);
  }
  // Une direction dont tous les départs à venir sont supprimés reste visible.
  for (const [k, l] of supprimes) if (!vus.has(k)) vus.set(k, l[0]);
  return [...vus.values()].sort((a, b) => (avant(a, b) ? -1 : avant(b, a) ? 1 : 0));
}

// Le tout prochain départ, tous arrêts confondus (carte de l’accueil) ; un
// départ supprimé n’en est pas un.
export function toutProchain(arrets, maintenant) {
  let mieux = null;
  for (const a of arrets) {
    const d = aVenir(a.departs, maintenant).find((x) => !estSupprime(x));
    if (d && (!mieux || avant(d, mieux.depart))) mieux = { arret: a, depart: d };
  }
  return mieux;
}

// La carte de l’accueil (porteur, 23 décembre 2026) : le prochain départ de
// l’arrêt le plus proche de la mairie, comme la tête de l’écran. Le tout
// prochain départ, tous arrêts confondus, donnait la même gare dans presque
// toutes les communes. Un arrêt sans départ aujourd’hui cède la place au
// suivant ; plus rien aujourd’hui : le plus proche qui a un départ. À égale
// distance (deux quais du même nom), le départ le plus tôt.
export function prochainAuPlusPres(arrets, maintenant) {
  const parDistance = new Map();
  for (const a of arrets) {
    const km = a.distance_km ?? Infinity;
    (parDistance.get(km) ?? parDistance.set(km, []).get(km)).push(a);
  }
  const candidats = [...parDistance].sort(([x], [y]) => (x === y ? 0 : x - y))
    .map(([, l]) => toutProchain(l, maintenant)).filter(Boolean);
  return candidats.find((c) => c.depart.jour === maintenant.date) ?? candidats[0] ?? null;
}

// Ce que l’info trafic dit d’un départ, en toutes lettres (la couleur ne fait
// que le rappeler, RGAA 1.1) ; null si elle n’en dit rien.
export function etatTrafic(d) {
  if (d.etat === 'supprime') return 'Supprimé';
  if (d.etat === 'saute') return 'Ne s’arrête pas à cet arrêt';
  if (!Number.isInteger(d.retard_min)) return null;
  if (d.retard_min > 0) return `Retard ${d.retard_min} min — départ prévu à ${heureReelle(d)}`;
  if (d.retard_min < 0) return `En avance de ${-d.retard_min} min — départ prévu à ${heureReelle(d)}`;
  return 'À l’heure';
}

const JOUR_LONG = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const ecart = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

// « 14:20 », « dans 12 min » (aujourd’hui, 30 min au plus), « demain 06:44 », « lundi 15 décembre, 06:44 ».
export function quand(d, maintenant) {
  const n = ecart(maintenant.date, d.jour);
  if (n === 0) {
    if (estSupprime(d)) return d.heure;
    const m = minutesReelles(d) - minutes(maintenant.heure);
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
    // Info trafic : en toutes lettres à côté de l’heure prévue.
    const t = d.etat === 'supprime' ? 'supprimé' : d.etat === 'saute' ? 'pas d’arrêt'
      : Number.isInteger(d.retard_min) && d.retard_min !== 0 ? `${d.retard_min > 0 ? '+' : '−'}${Math.abs(d.retard_min)} min` : null;
    parDirection.get(k).heures.push(t ? `${d.heure} (${t})` : d.heure);
  }
  return [...parDirection.values()].sort((a, b) => (a.heures[0] < b.heures[0] ? -1 : 1));
}

// « Car 8 » ou « Train K16 » ; un train sans numéro de ligne : « Train ».
export const libelleLigne = (d) => `${d.train ? 'Train' : 'Car'}${d.ligne ? ` ${d.ligne}` : ''}`;

// L’info trafic d’un écran hors ligne n’est plus d’actualité : on la retire
// (retards, suppressions, alertes) plutôt que d’afficher un retard d’hier.
export function sansTempsReel(d) {
  return {
    ...d,
    trafic: { flux: (d.trafic?.flux ?? []).map((f) => ({ ...f, frais: false })), alertes: [] },
    arrets: d.arrets.map((a) => ({ ...a, departs: a.departs.map(({ retard_min: _r, etat: _e, ...x }) => x) })),
  };
}

// « Autour de moi » (porteur, 14 décembre 2026) : le serveur ne reçoit que la
// position arrondie (≈ 1 km) et renvoie les arrêts de car à 3 km de ce point,
// avec leurs coordonnées. Ici, avec la position exacte qui ne quitte pas le
// téléphone, la distance est recalculée et seuls les arrêts de car à 2 km au
// plus sont gardés ; les gares (les deux mieux desservies) restent.
export const RAYON_CAR_KM = 2;
export function distanceKm(a, b) {
  const r = (x) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.latitude - a.latitude) / 2) ** 2
    + Math.cos(r(a.latitude)) * Math.cos(r(b.latitude)) * Math.sin(r(b.longitude - a.longitude) / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}
export function autourExact(arrets, position) {
  return arrets
    .map((a) => (Number.isFinite(a.latitude) && Number.isFinite(a.longitude) ? { ...a, distance_km: distanceKm(position, a) } : a))
    .filter((a) => a.train || a.distance_km === null || a.distance_km <= RAYON_CAR_KM)
    .sort((x, y) => Number(x.train) - Number(y.train) || (x.distance_km ?? 99) - (y.distance_km ?? 99) || x.nom.localeCompare(y.nom, 'fr'));
}
