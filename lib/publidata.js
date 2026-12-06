// Import des déchetteries depuis Publidata (décision 0038).
//
// Beaucoup d’intercommunalités publient leurs déchetteries dans un widget
// Publidata (« Mes déchets ») : nom, adresse, coordonnées, horaires au format
// OpenStreetMap `opening_hours`, déchets acceptés. L’admin du territoire colle
// l’adresse de ce widget ; on lit l’API publique et on convertit vers notre
// modèle (horaires d’été et d’hiver, bascules MM-JJ).
//
// Rien d’inventé : ce que le modèle ne sait pas porter (jours fériés,
// aménagements datés à venir) n’est pas approximé, il est rendu en
// avertissement nommé, à saisir à la main (fermeture exceptionnelle).
const DELAI_MS = 15_000;
const API = 'https://api.publidata.io/v2/search';
const JOURS = { Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6, Su: 7 };
const MOIS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;
const deux = (n) => String(n).padStart(2, '0');

// Identifiant du service de collecte dans l’adresse du widget :
// …/collectes/253615/…, …/waste_collections/253615/…, ou le nombre seul.
export function identifiantService(adresse) {
  const s = String(adresse ?? '').trim();
  if (/^\d{1,12}$/.test(s)) return s;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const m = u.pathname.match(/\/(?:collectes|waste_collections)\/(\d{1,12})(?:\/|$)/);
  return m ? m[1] : null;
}

// « Mo,We-Sa » → [1, 3, 4, 5, 6] ; null si illisible.
function lireJours(t) {
  const jours = new Set();
  for (const p of t.split(',')) {
    const [a, b] = p.split('-');
    if (!(a in JOURS) || (b !== undefined && !(b in JOURS))) return null;
    const fin = JOURS[b ?? a];
    for (let j = JOURS[a]; ; j = (j % 7) + 1) { jours.add(j); if (j === fin) break; }
  }
  return [...jours].sort();
}

// « Jan-Mar,Oct-Dec » → ensemble des mois ; null si illisible.
function lireMois(t) {
  const mois = new Set();
  for (const p of t.split(',')) {
    const [a, b] = p.split('-');
    if (!(a in MOIS) || (b !== undefined && !(b in MOIS))) return null;
    const fin = MOIS[b ?? a];
    for (let m = MOIS[a]; ; m = (m % 12) + 1) { mois.add(m); if (m === fin) break; }
  }
  return mois;
}

// « 09:00-12:00,14:00-18:00 » → plages ; 'off' → [] ; null si illisible.
function lirePlages(t) {
  if (t === 'off' || t === 'closed') return [];
  const plages = [];
  for (const p of t.split(',')) {
    const [o, f] = p.split('-');
    if (!HEURE.test(o ?? '') || !HEURE.test(f ?? '') || f <= o) return null;
    plages.push({ ouverture: o, fermeture: f });
  }
  return plages;
}

// Une règle `opening_hours` du sous-ensemble utilisé par Publidata :
// [mois] jours plages. Renvoie { mois|null, jours, plages } ou { erreur }.
export function lireRegle(regle) {
  const t = regle.trim().split(/\s+/);
  if (/^\d{4}$/.test(t[0])) return { datee: true };
  if (t[0] === 'PH') return { feries: t.slice(1).join(' ') };
  let mois = null;
  if (t.length === 3) { mois = lireMois(t.shift()); if (!mois) return { erreur: regle }; }
  if (t.length !== 2) return { erreur: regle };
  const jours = lireJours(t[0]); const plages = lirePlages(t[1]);
  if (!jours || !plages) return { erreur: regle };
  return { mois, jours, plages };
}

// Horaires d’un site : règles des plannings permanents (default, regular),
// découpées en été et hiver selon leurs mois. Une règle plus tardive remplace
// une plus ancienne pour un même jour (sémantique OpenStreetMap).
export function convertirSite(f, aujourdhui) {
  const avertissements = [];
  const regles = [];
  for (const s of Array.isArray(f.schedules) ? f.schedules : []) {
    const oh = String(s?.opening_hours ?? '');
    const fin = String(s?.end_at ?? '').slice(0, 10);
    if (s?.schedule_type === 'closing_exception' || s?.schedule_type === 'exception' || /^\d{4}\s/.test(oh.trim())) {
      if (fin && fin >= aujourdhui) avertissements.push(`aménagement daté non importé : « ${s.name ?? oh} » (${oh})`);
      continue;
    }
    for (const r of oh.split(';').filter((x) => x.trim())) {
      const l = lireRegle(r);
      if (l.feries) { if (s.schedule_type === 'public_holiday' && l.feries === 'off') avertissements.push('fermée les jours fériés : à saisir en fermetures exceptionnelles'); else avertissements.push(`jours fériés non importés (${r.trim()})`); continue; }
      if (l.datee) continue;
      if (l.erreur) { avertissements.push(`horaire illisible non importé : « ${l.erreur.trim()} »`); continue; }
      regles.push(l);
    }
  }
  if (!regles.length) return { erreur: 'aucun horaire permanent lisible' };
  // Saisons : mois des règles saisonnières. Été = celui qui contient juillet.
  const saisons = regles.filter((r) => r.mois);
  const moisEte = saisons.find((r) => r.mois.has(7))?.mois ?? null;
  const moisHiver = saisons.find((r) => r.mois.has(1))?.mois ?? null;
  if (saisons.length && (!moisEte || !moisHiver)) return { erreur: 'saisons non reconnues' };
  for (const r of saisons) {
    const ete = [...r.mois].every((m) => moisEte.has(m)); const hiver = [...r.mois].every((m) => moisHiver.has(m));
    if (!ete && !hiver) return { erreur: 'saisons non reconnues' };
  }
  const construire = (moisSaison) => {
    const parJour = new Map();
    for (const r of regles) {
      if (r.mois && (!moisSaison || ![...r.mois].every((m) => moisSaison.has(m)))) continue;
      for (const j of r.jours) parJour.set(j, r.plages);
    }
    return [...parJour].sort(([a], [b]) => a - b).flatMap(([jour, plages]) => plages.map((p) => ({ jour, ...p })));
  };
  // Bascule : 1ᵉʳ jour du premier mois de la saison (mois consécutifs, de façon circulaire).
  const debut = (m) => { let d = [...m][0]; while (m.has(((d + 10) % 12) + 1) && m.size < 12) d = ((d + 10) % 12) + 1; return `${deux(d)}-01`; };
  const site = {
    nom: String(f.name ?? '').trim(),
    adresse: String(f.address ?? f.locations?.[0]?.address ?? '').trim(),
    latitude: Number(f.location?.lat), longitude: Number(f.location?.lon),
    horaires_ete: construire(moisEte), horaires_hiver: construire(moisHiver),
    // Sans saisons, les deux jeux sont identiques : la bascule est sans effet.
    bascule_ete: moisEte ? debut(moisEte) : null, bascule_hiver: moisHiver ? debut(moisHiver) : null,
    dechets_acceptes: [...new Set((f.services ?? []).flatMap((x) => x?.metas?.accepted_waste ?? []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 50),
  };
  return { site, avertissements };
}

// Les sites d’une réponse de l’API (déchetteries ouvertes du service).
export function convertirReponse(reponse, aujourdhui) {
  const hits = reponse?.hits?.hits;
  if (!Array.isArray(hits)) throw new Error('Publidata : réponse mal formée');
  const sites = []; const refus = [];
  for (const h of hits) {
    const f = h?._source ?? {};
    if (f.facility_type?.name && f.facility_type.name !== 'Déchetterie') continue;
    const r = convertirSite(f, aujourdhui);
    if (r.erreur) refus.push({ nom: String(f.name ?? '?'), erreur: r.erreur }); else sites.push(r);
  }
  // Site sans saisons : ses deux jeux d’horaires sont identiques, la bascule
  // est sans effet ; on reprend celle d’un autre site de l’import, pour la
  // cohérence de l’affichage, et on le dit.
  const ref = sites.find((s) => s.site.bascule_ete && s.site.bascule_hiver)?.site;
  for (const s of sites) {
    if (s.site.bascule_ete) continue;
    if (ref) { s.site.bascule_ete = ref.bascule_ete; s.site.bascule_hiver = ref.bascule_hiver; } else { s.site.bascule_ete = '04-01'; s.site.bascule_hiver = '10-01'; s.avertissements.push('horaires identiques toute l’année'); }
  }
  return { sites, refus };
}

export function creerSourceDechetteries(f = fetch) {
  return async (service) => {
    const u = `${API}?size=1000&types=Facility&services[]=${encodeURIComponent(service)}&facility_status[]=opened`;
    const r = await f(u, { signal: AbortSignal.timeout(DELAI_MS), headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`Publidata : HTTP ${r.status}`);
    return r.json();
  };
}
