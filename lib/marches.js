// Marchés du territoire (T27, décision 0057).
//
// Les dates de passage se calculent en DATES DE CALENDRIER à l’heure de Paris
// (ADR-0031 de MAT : un nombre de jours n’est jamais une durée divisée par
// 86 400 000). Une date est une chaîne AAAA-MM-JJ ; le jour de la semaine se
// lit sur cette date à midi UTC, donc sans changement d’heure possible.

export const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
export const HORIZON_JOURS = 7; // aujourd’hui + les six jours suivants

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Date du calendrier de Paris pour un instant donné.
export function dateParis(instant = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

const midi = (d) => new Date(`${d}T12:00:00Z`);
export const dateValide = (d) => typeof d === 'string' && DATE.test(d) && midi(d).toISOString().slice(0, 10) === d;
export const ajouterJours = (d, n) => { const x = midi(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const jourIso = (d) => ((midi(d).getUTCDay() + 6) % 7) + 1;

// Les passages d’un marché sur l’horizon, à partir de la date de Paris du jour.
// Une date annulée reste dans la liste, marquée — elle ne disparaît pas.
export function passages(m, aujourdhui, horizon = HORIZON_JOURS) {
  const annulees = new Map((m.annulations ?? []).map((a) => [String(a.date).slice(0, 10), a.motif]));
  const du = m.du ? String(m.du).slice(0, 10) : null;
  const au = m.au ? String(m.au).slice(0, 10) : null;
  const liste = [];
  for (let i = 0; i < horizon; i += 1) {
    const date = ajouterJours(aujourdhui, i);
    if (!m.jours.includes(jourIso(date))) continue;
    if ((du && date < du) || (au && date > au)) continue;
    liste.push({
      date, ecart: i, groupe: i === 0 ? 'aujourdhui' : i === 1 ? 'demain' : 'semaine',
      annule: annulees.has(date), motif: annulees.get(date) ?? null,
    });
  }
  return liste;
}

const texte = (v, max) => (typeof v === 'string' ? v.trim() : '').slice(0, max + 1);

// Saisie de la mairie.
export function lireMarche(b = {}) {
  const nom = texte(b.nom, 120);
  if (!nom || nom.length > 120) return { erreur: 'nom : 1 à 120 caractères' };
  const lieu = texte(b.lieu, 200);
  if (!lieu || lieu.length > 200) return { erreur: 'lieu : 1 à 200 caractères' };
  const vide = (v) => v === undefined || v === null || v === '';
  let latitude = null; let longitude = null;
  if (!vide(b.latitude) || !vide(b.longitude)) {
    latitude = Number(b.latitude); longitude = Number(b.longitude);
    if (vide(b.latitude) || vide(b.longitude) || !Number.isFinite(latitude) || !Number.isFinite(longitude)
      || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return { erreur: 'coordonnées : latitude et longitude ensemble' };
  }
  const jours = Array.isArray(b.jours) ? [...new Set(b.jours.map(Number))].sort() : [];
  if (!jours.length || jours.some((j) => !Number.isInteger(j) || j < 1 || j > 7)) return { erreur: 'jours : au moins un jour de la semaine' };
  if (!HEURE.test(b.heure_debut ?? '') || !HEURE.test(b.heure_fin ?? '')) return { erreur: 'heures : HH:MM' };
  if (b.heure_fin <= b.heure_debut) return { erreur: 'l’heure de fin suit l’heure de début' };
  let du = null; let au = null;
  if (!vide(b.du) || !vide(b.au)) {
    if (!dateValide(b.du) || !dateValide(b.au)) return { erreur: 'période : date de début et de fin' };
    if (b.au < b.du) return { erreur: 'période : la fin suit le début' };
    du = b.du; au = b.au;
  }
  const actif = b.actif === undefined ? true : b.actif;
  if (typeof actif !== 'boolean') return { erreur: 'actif : oui ou non' };
  return { donnees: { nom, lieu, latitude, longitude, jours, heure_debut: b.heure_debut, heure_fin: b.heure_fin, du, au, actif } };
}

export function lireAnnulation(b = {}) {
  if (!dateValide(b.date)) return { erreur: 'date : AAAA-MM-JJ' };
  const motif = texte(b.motif, 200);
  if (!motif || motif.length > 200) return { erreur: 'motif : 1 à 200 caractères' };
  return { donnees: { date: b.date, motif } };
}
