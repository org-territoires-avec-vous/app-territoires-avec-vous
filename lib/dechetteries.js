// Déchetteries du territoire (BF-07 ; T16).
//
// La comcom gère chaque site (adresse, horaires d’été et d’hiver, bascules,
// déchets acceptés, fermetures exceptionnelles). L’habitant voit d’abord le
// site le plus proche de SA mairie, avec « ouverte » ou « fermée » calculé à
// l’heure de Paris (jamais à l’heure du serveur), puis les autres.
//
// Horaires : [{ jour: 1 (lundi) … 7 (dimanche), ouverture: 'HH:MM', fermeture: 'HH:MM' }].
// Bascules : 'MM-JJ' (début de l’été, début de l’hiver), chaque année.
const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MOIS_JOUR = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const PARIS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
});
const NUMERO_JOUR = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

// Date, jour de la semaine et heure à Paris.
export function heureDeParis(instant) {
  const p = Object.fromEntries(PARIS.formatToParts(instant).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, moisJour: `${p.month}-${p.day}`, jour: NUMERO_JOUR[p.weekday], heure: `${p.hour}:${p.minute}` };
}

export function saison(d, moisJour) {
  const { bascule_ete: e, bascule_hiver: h } = d;
  const ete = e <= h ? moisJour >= e && moisJour < h : moisJour >= e || moisJour < h;
  return ete ? 'ete' : 'hiver';
}

// État d’un site à un instant : { ouverte, saison, fermeture?, aujourdhui: [plages] }.
export function etatSite(d, fermetures, instant) {
  const p = heureDeParis(instant);
  const s = saison(d, p.moisJour);
  const plages = (s === 'ete' ? d.horaires_ete : d.horaires_hiver)
    .filter((h) => h.jour === p.jour).sort((a, b) => a.ouverture.localeCompare(b.ouverture));
  const fermeture = fermetures.find((f) => f.du <= p.date && p.date <= f.au) ?? null;
  const ouverte = !fermeture && d.actif && plages.some((h) => h.ouverture <= p.heure && p.heure < h.fermeture);
  return {
    ouverte, saison: s, jour: JOURS[p.jour - 1],
    aujourdhui: fermeture ? [] : plages.map((h) => ({ ouverture: h.ouverture, fermeture: h.fermeture })),
    ...(fermeture && { fermeture: { du: fermeture.du, au: fermeture.au, motif: fermeture.motif } }),
  };
}

// Distance (km) à vol d’oiseau.
export function distanceKm(a, b) {
  const r = (x) => (x * Math.PI) / 180;
  const dLat = r(b.latitude - a.latitude); const dLon = r(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.latitude)) * Math.cos(r(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Sites ordonnés : le plus proche de la mairie d’abord. Sans coordonnées de la
// mairie, aucun site n’est annoncé « le plus proche » (ordre alphabétique).
export function ordonner(sites, mairie) {
  const connue = mairie && Number.isFinite(mairie.latitude) && Number.isFinite(mairie.longitude);
  const avec = sites.map((s) => ({ ...s, distance_km: connue ? Math.round(distanceKm(mairie, s) * 10) / 10 : null }));
  return avec.sort((a, b) => (connue ? a.distance_km - b.distance_km : 0) || a.nom.localeCompare(b.nom, 'fr'));
}

function lireHoraires(liste) {
  if (!Array.isArray(liste) || liste.length > 50) return null;
  const sortie = [];
  for (const h of liste) {
    if (!Number.isInteger(h?.jour) || h.jour < 1 || h.jour > 7 || !HEURE.test(h.ouverture ?? '') || !HEURE.test(h.fermeture ?? '') || h.fermeture <= h.ouverture) return null;
    sortie.push({ jour: h.jour, ouverture: h.ouverture, fermeture: h.fermeture });
  }
  return sortie;
}

export function lireSite(b = {}) {
  const nom = typeof b.nom === 'string' ? b.nom.trim() : '';
  const adresse = typeof b.adresse === 'string' ? b.adresse.trim() : '';
  if (!nom || nom.length > 100 || !adresse || adresse.length > 300) return { erreur: 'nom et adresse attendus' };
  const lat = b.latitude; const lon = b.longitude;
  if (![lat, lon].every((x) => typeof x === 'number' && Number.isFinite(x)) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { erreur: 'coordonnées attendues' };
  const ete = lireHoraires(b.horaires_ete); const hiver = lireHoraires(b.horaires_hiver);
  if (!ete || !hiver) return { erreur: 'horaires : [{jour 1–7, ouverture HH:MM, fermeture HH:MM}]' };
  if (!MOIS_JOUR.test(b.bascule_ete ?? '') || !MOIS_JOUR.test(b.bascule_hiver ?? '') || b.bascule_ete === b.bascule_hiver) return { erreur: 'bascules : MM-JJ, distinctes' };
  const dechets = b.dechets_acceptes ?? [];
  if (!Array.isArray(dechets) || dechets.length > 50 || !dechets.every((x) => typeof x === 'string' && x.trim() && x.length <= 200)) return { erreur: 'déchets acceptés : liste de libellés' };
  if (b.actif !== undefined && typeof b.actif !== 'boolean') return { erreur: 'actif : oui ou non' };
  return {
    site: {
      nom, adresse, latitude: lat, longitude: lon, horaires_ete: ete, horaires_hiver: hiver,
      bascule_ete: b.bascule_ete, bascule_hiver: b.bascule_hiver, dechets_acceptes: dechets.map((x) => x.trim()), actif: b.actif ?? true,
    },
  };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function lireFermetures(liste) {
  if (!Array.isArray(liste) || liste.length > 50) return { erreur: 'fermetures : liste attendue' };
  const sortie = [];
  for (const f of liste) {
    const motif = typeof f?.motif === 'string' ? f.motif.trim() : '';
    if (!DATE.test(f?.du ?? '') || !DATE.test(f?.au ?? '') || Number.isNaN(Date.parse(f.du)) || Number.isNaN(Date.parse(f.au)) || f.au < f.du || !motif || motif.length > 200) {
      return { erreur: 'fermeture : du, au (AAAA-MM-JJ, au ≥ du) et motif' };
    }
    sortie.push({ du: f.du, au: f.au, motif });
  }
  return { fermetures: sortie };
}

// Valeurs d’un site lu (lireSite), dans l’ordre des colonnes écrites.
export const valeurs = (s) => [s.nom, s.adresse, s.latitude, s.longitude, JSON.stringify(s.horaires_ete), JSON.stringify(s.horaires_hiver),
  s.bascule_ete, s.bascule_hiver, s.dechets_acceptes, s.actif];

// Écriture d’un import Publidata déjà converti (décision 0038), partagée par la
// route de la console et l’amorçage de la recette : un site de même nom, dans
// CE territoire, est mis à jour (état actif et fermetures conservés), sinon créé.
export async function enregistrerImport(q, territoireId, lus) {
  const rapport = { crees: [], mis_a_jour: [], refuses: [...lus.refus], avertissements: [] };
  for (const { site, avertissements } of lus.sites) {
    const l = lireSite(site);
    if (l.erreur) { rapport.refuses.push({ nom: site.nom || '?', erreur: l.erreur }); continue; }
    const s = l.site;
    const { rows: [existe] } = await q.query(
      'SELECT id, actif FROM dechetterie WHERE territoire_id = $1 AND lower(nom) = lower($2) LIMIT 1', [territoireId, s.nom],
    );
    const v = valeurs({ ...s, actif: existe?.actif ?? true });
    if (existe) {
      await q.query(
        `UPDATE dechetterie SET nom = $2, adresse = $3, latitude = $4, longitude = $5, horaires_ete = $6, horaires_hiver = $7,
                bascule_ete = $8, bascule_hiver = $9, dechets_acceptes = $10, actif = $11 WHERE id = $1`, [existe.id, ...v]);
      rapport.mis_a_jour.push(s.nom);
    } else {
      await q.query(
        `INSERT INTO dechetterie (territoire_id, nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver, dechets_acceptes, actif)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`, [territoireId, ...v]);
      rapport.crees.push(s.nom);
    }
    for (const a of avertissements) rapport.avertissements.push({ nom: s.nom, message: a });
  }
  return rapport;
}
