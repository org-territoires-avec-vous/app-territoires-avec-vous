// Entreprises de la commune, lues dans Sirene (T31, décision 0068), par l’API
// Recherche d’entreprises (recherche-entreprises.api.gouv.fr, sans clé).
//
// Format relevé dans le code source de l’API (dépôt public
// annuaire-entreprises-data-gouv-fr/search-api, models/unite_legale.py) : une
// unité légale porte `nature_juridique`, `statut_diffusion` (« O » diffusible,
// « P » partiellement), `complements.est_entrepreneur_individuel` et
// `matching_etablissements` : ses établissements situés dans la commune
// demandée (`commune` = code INSEE, `etat_administratif` « A » ou « F »,
// `activite_principale` « 47.11B », `liste_enseignes`, `nom_commercial`,
// `adresse`, `siret`). ⚠️ api injoignable en développement : à vérifier en
// recette sur une vraie réponse.
//
// Filtres ÉCRITS ICI et testés (non réglables par commune) :
//   • établissement actif, situé dans la commune, diffusible ;
//   • activité qui reçoit du public (liste RETENUES ci-dessous) — SCI, holdings,
//     immobilier, finance ne figurent pas dans la liste ;
//   • ni personne publique (7…), ni association ou autre groupement (9…) ;
//   • une entreprise individuelle sans enseigne ni nom commercial n’est pas
//     affichée : sa dénomination est le nom d’une personne. Aucun nom de
//     dirigeant n’est jamais repris.
const API = 'https://recherche-entreprises.api.gouv.fr/search';
const PAR_PAGE = 25; // maximum de l’API
export const PAGES_MAX = 40; // 1 000 unités légales : au-delà, l’état le dit
const PAUSE_MS = 200; // l’API limite à 7 requêtes par seconde

// Sections NAF demandées à l’API (réduit le volume) ; le tri fin est ci-dessous.
const SECTIONS = 'A,C,F,G,H,I,M,N,P,Q,R,S';

// Activités retenues : préfixe du code NAF sans point → libellé affiché.
// Le préfixe le plus long l’emporte.
export const RETENUES = {
  '01': 'Agriculture et élevage', '02': 'Sylviculture et exploitation forestière', '03': 'Pêche et aquaculture',
  10: 'Alimentation (fabrication)', 11: 'Fabrication de boissons', 13: 'Textile', 14: 'Habillement',
  15: 'Cuir et chaussure', 16: 'Travail du bois', 18: 'Imprimerie', 23: 'Travail de la pierre, du verre, de la céramique',
  25: 'Métallerie, serrurerie', 31: 'Fabrication de meubles', 32: 'Artisanat et fabrications diverses',
  33: 'Réparation et installation de machines',
  41: 'Construction de bâtiments', 42: 'Génie civil', 43: 'Travaux du bâtiment',
  45: 'Commerce et réparation automobile', 46: 'Commerce de gros', 47: 'Commerce de détail',
  4932: 'Taxi', 55: 'Hébergement', 56: 'Restauration',
  7420: 'Photographie', 75: 'Vétérinaire', 79: 'Agence de voyages',
  812: 'Nettoyage', 813: 'Paysagiste', 855: 'Enseignement (auto-école, cours…)',
  86: 'Santé', 87: 'Hébergement médico-social', 88: 'Action sociale',
  93: 'Sport et loisirs', 95: 'Réparation de biens personnels', 96: 'Services à la personne (coiffure, beauté…)',
};
const PREFIXES = Object.keys(RETENUES).sort((a, b) => b.length - a.length);

// Secteurs larges, pour regrouper l’écran habitant (l’activité fine reste
// affichée sur chaque fiche). Déduits de l’activité, donc du code NAF : rien
// n’est deviné. Une activité saisie par l’entreprise elle-même, hors de cette
// liste, va dans « Autres activités ».
export const AUTRES_ACTIVITES = 'Autres activités';
const SECTEURS = {
  Agriculture: ['Agriculture et élevage', 'Sylviculture et exploitation forestière', 'Pêche et aquaculture'],
  'Artisanat et fabrication': ['Alimentation (fabrication)', 'Fabrication de boissons', 'Textile', 'Habillement', 'Cuir et chaussure',
    'Travail du bois', 'Imprimerie', 'Travail de la pierre, du verre, de la céramique', 'Métallerie, serrurerie', 'Fabrication de meubles',
    'Artisanat et fabrications diverses', 'Réparation et installation de machines'],
  'Bâtiment et travaux': ['Construction de bâtiments', 'Génie civil', 'Travaux du bâtiment'],
  Commerces: ['Commerce de gros', 'Commerce de détail'],
  'Automobile et transport': ['Commerce et réparation automobile', 'Taxi'],
  'Restauration et hébergement': ['Hébergement', 'Restauration'],
  'Santé et social': ['Santé', 'Hébergement médico-social', 'Action sociale', 'Vétérinaire'],
  Services: ['Photographie', 'Agence de voyages', 'Nettoyage', 'Paysagiste', 'Enseignement (auto-école, cours…)',
    'Réparation de biens personnels', 'Services à la personne (coiffure, beauté…)'],
  'Sport et loisirs': ['Sport et loisirs'],
};
const SECTEUR_DE = new Map(Object.entries(SECTEURS).flatMap(([secteur, activites]) => activites.map((a) => [a, secteur])));
export const secteur = (activite) => SECTEUR_DE.get(activite) ?? AUTRES_ACTIVITES;

export function activite(code) {
  const c = String(code ?? '').replace(/\./g, '').toUpperCase();
  if (!/^\d{4}[A-Z]$/.test(c)) return null;
  const p = PREFIXES.find((x) => c.startsWith(x));
  return p ? RETENUES[p] : null;
}

const texte = (v) => (typeof v === 'string' && v.trim() && v !== '[NON-DIFFUSIBLE]' ? v.trim() : null);

// Une page de résultats → fiches de la commune.
export function versFiches(resultats, codeInsee) {
  const fiches = [];
  for (const ul of Array.isArray(resultats) ? resultats : []) {
    if (ul?.statut_diffusion !== 'O') continue;
    const nature = String(ul.nature_juridique ?? '');
    if (/^[79]/.test(nature)) continue;
    const individuelle = ul.complements?.est_entrepreneur_individuel === true || nature === '1000';
    for (const e of Array.isArray(ul.matching_etablissements) ? ul.matching_etablissements : []) {
      if (e?.etat_administratif !== 'A' || e.commune !== codeInsee) continue;
      if (e.statut_diffusion_etablissement && e.statut_diffusion_etablissement !== 'O') continue;
      if (!/^\d{14}$/.test(String(e.siret ?? ''))) continue;
      const act = activite(e.activite_principale ?? ul.activite_principale);
      if (!act) continue;
      const enseigne = (Array.isArray(e.liste_enseignes) ? e.liste_enseignes.map(texte).find(Boolean) : null) ?? texte(e.nom_commercial);
      const nom = enseigne ?? (individuelle ? null : texte(ul.nom_raison_sociale) ?? texte(ul.nom_complet));
      if (!nom) continue;
      fiches.push({
        cle: `siret:${e.siret}`,
        nom: nom.slice(0, 200),
        activite: act,
        adresse: texte(e.adresse)?.slice(0, 300) ?? null,
      });
    }
  }
  return fiches;
}

const pause = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });

// Toutes les pages pour une commune. Lève une erreur si l’API ne répond pas
// ou répond hors format : l’appelant ne retire alors rien.
export async function lireEntreprises(codeInsee, { fetch: f = globalThis.fetch, pauseMs = PAUSE_MS } = {}) {
  const fiches = []; let tronquee = false;
  for (let page = 1; page <= PAGES_MAX; page += 1) {
    const p = new URLSearchParams({
      code_commune: codeInsee, etat_administratif: 'A', section_activite_principale: SECTIONS,
      limite_matching_etablissements: '100', per_page: String(PAR_PAGE), page: String(page),
    });
    const r = await f(`${API}?${p}`, { signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`Sirene : HTTP ${r.status}`);
    const d = await r.json();
    if (!Array.isArray(d?.results)) throw new Error('Sirene : réponse sans liste de résultats');
    fiches.push(...versFiches(d.results, codeInsee));
    const total = Number(d.total_pages) || 1;
    if (page >= total) return { fiches, tronquee };
    if (page === PAGES_MAX) tronquee = true;
    if (pauseMs) await pause(pauseMs);
  }
  return { fiches, tronquee };
}
