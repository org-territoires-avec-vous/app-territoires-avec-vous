// Sources du préremplissage de la fiche commune (BF-30, BF-60 ; T10).
//
//   • annuaire : Annuaire de l’administration (service-public.fr) — adresse,
//     téléphone, e-mail, site internet et horaires de la mairie ;
//   • rne : Répertoire national des élus (data.gouv.fr) — nom, prénom, fonction.
//     Rien d’autre (ni date de naissance, ni profession : minimisation) ;
//   • gpu : Géoportail de l’Urbanisme (apicarto IGN) — commune au RNU ou non,
//     zone au point de la mairie, lien vers le règlement de la zone.
//
// Chaque source renvoie { champs } (seulement ce qu’elle a trouvé) ou lève une
// erreur : l’appelant la nomme, et l’activation continue (rien d’inventé).
// Aucun appel n’est fait en test : les sources sont injectées (fixtures).
const DELAI_MS = 15_000;

export const LIBELLES = {
  annuaire: 'Annuaire de l’administration',
  rne: 'Répertoire national des élus',
  gpu: 'Géoportail de l’Urbanisme',
};

async function lireJson(url, nom, f) {
  const r = await f(url, { signal: AbortSignal.timeout(DELAI_MS), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`${nom} : HTTP ${r.status}`);
  return r.json();
}

// L’Annuaire sert ses champs composés en JSON… dans des chaînes.
function json(v) {
  if (typeof v !== 'string') return v ?? null;
  try { return JSON.parse(v); } catch { return v; }
}
const liste = (v) => { const x = json(v); return Array.isArray(x) ? x : x ? [x] : []; };
const heure = (h) => (typeof h === 'string' && /^\d{2}:\d{2}/.test(h) ? h.slice(0, 5) : null);
const texte = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function normaliserAnnuaire(reponse) {
  const fiches = Array.isArray(reponse?.results) ? reponse.results : null;
  if (!fiches) throw new Error('annuaire : réponse mal formée');
  // La mairie elle-même, pas une mairie déléguée ni une annexe.
  const m = fiches.find((r) => liste(r.pivot).some((p) => p?.type_service_local === 'mairie'));
  if (!m) return { champs: {} };
  const champs = {};
  const adr = liste(m.adresse).find((a) => a?.type_adresse === 'Adresse') ?? null;
  if (adr) {
    const ligne = [texte(adr.numero_voie), texte(adr.complement1), texte(adr.complement2)].filter(Boolean).join(', ');
    const ville = [texte(adr.code_postal), texte(adr.nom_commune)].filter(Boolean).join(' ');
    if (ligne && ville) champs.adresse_mairie = `${ligne}, ${ville}`;
  }
  const tel = liste(m.telephone).map((t) => texte(t?.valeur)).find(Boolean);
  if (tel) champs.telephone = tel;
  const courriel = String(m.adresse_courriel ?? '').split(/[;,\s]+/).find((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
  if (courriel) champs.email = courriel.toLowerCase();
  // Site de la mairie (décision 0068) : en https seulement, rien n’est deviné.
  const site = liste(m.site_internet).map((x) => texte(typeof x === 'string' ? x : x?.valeur)).find((x) => x && /^https:\/\/[^\s]+$/.test(x));
  if (site && site.length <= 500) champs.site_internet = site;
  const horaires = liste(m.plage_ouverture).map((p) => ({
    du: texte(p?.nom_jour_debut),
    au: texte(p?.nom_jour_fin) ?? texte(p?.nom_jour_debut),
    plages: [[p?.valeur_heure_debut_1, p?.valeur_heure_fin_1], [p?.valeur_heure_debut_2, p?.valeur_heure_fin_2]]
      .map(([d, f]) => ({ debut: heure(d), fin: heure(f) })).filter((x) => x.debut && x.fin),
    commentaire: texte(p?.commentaire),
  })).filter((h) => h.du && h.plages.length);
  if (horaires.length) champs.horaires = horaires;
  return { champs };
}

// Clés de colonnes du RNE comparées sans accents ni ponctuation (« Nom de l’élu »).
const cle = (k) => k.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function colonne(ligne, nom) {
  const k = Object.keys(ligne).find((x) => cle(x) === nom);
  return k ? texte(ligne[k]) : null;
}
const rang = (f) => (f === null ? 3 : /^maire$/i.test(f) ? 0 : /adjoint/i.test(f) ? 1 : 2);

export function normaliserRne(reponse) {
  const lignes = Array.isArray(reponse?.data) ? reponse.data : null;
  if (!lignes) throw new Error('RNE : réponse mal formée');
  // Une page suivante = liste tronquée : la garder ferait disparaître des élus sans le dire.
  if (reponse?.links?.next || (Number.isInteger(reponse?.meta?.total) && reponse.meta.total > lignes.length)) {
    throw new Error('RNE : réponse incomplète (plusieurs pages), agrandir page_size dans RNE_API_URL');
  }
  const elus = lignes.map((l) => ({
    nom: colonne(l, 'nom de l elu'),
    prenom: colonne(l, 'prenom de l elu'),
    fonction: colonne(l, 'libelle de la fonction'),
  })).filter((e) => e.nom && e.prenom);
  elus.sort((a, b) => rang(a.fonction) - rang(b.fonction) || a.nom.localeCompare(b.nom, 'fr'));
  return { champs: elus.length ? { elus } : {} };
}

export function normaliserGpu(commune, zone) {
  const p = commune?.features?.[0]?.properties;
  if (!Array.isArray(commune?.features)) throw new Error('Géoportail de l’Urbanisme : réponse mal formée');
  if (!p) return { champs: {} };
  if (p.is_rnu === true || p.is_rnu === 'true') return { champs: { sans_plu: true } };
  const champs = { sans_plu: false };
  const z = zone?.features?.[0]?.properties;
  if (z) {
    const libelle = [texte(z.libelle), texte(z.libelong)].filter(Boolean).join(' — ');
    if (libelle) champs.plu_zone_mairie = libelle;
    if (/^https:\/\//.test(z.urlfic ?? '')) champs.plu_lien = z.urlfic;
  }
  return { champs };
}

// Zone du PLU en un point (T17). `partition` (DU_<insee> ou DU_<siren>) permet
// de reconnaître une zone d’une AUTRE commune : ses règles ne sont pas les nôtres.
export function normaliserZone(reponse) {
  if (!Array.isArray(reponse?.features)) throw new Error('Géoportail de l’Urbanisme : réponse mal formée');
  const z = reponse.features[0]?.properties;
  if (!z) return null;
  return {
    code: texte(z.libelle), libelle: texte(z.libelong), type: texte(z.typezone),
    lien: /^https:\/\//.test(z.urlfic ?? '') ? z.urlfic : null, partition: texte(z.partition),
  };
}

// Sources réelles. Adresses surchargeables (recette, miroir) ; le RNE n’a pas
// d’adresse par défaut : sans RNE_API_URL, la source est « non configurée ».
export function creerSources({ fetch: f = fetch, env = process.env } = {}) {
  const annuaire = env.ANNUAIRE_API_URL || 'https://api-lannuaire.service-public.fr/api/explore/v2.1/catalog/datasets/api-lannuaire-administration/records';
  const gpu = env.GPU_API_URL || 'https://apicarto.ign.fr/api/gpu';
  const rne = env.RNE_API_URL || null;
  return {
    async annuaire(c) {
      const where = `pivot LIKE "mairie" AND code_insee_commune = "${c.code_insee}"`;
      return normaliserAnnuaire(await lireJson(`${annuaire}?limit=20&where=${encodeURIComponent(where)}`, 'annuaire', f));
    },
    async rne(c) {
      if (!rne) throw Object.assign(new Error('RNE : adresse non configurée (RNE_API_URL)'), { nonConfiguree: true });
      return normaliserRne(await lireJson(rne.replaceAll('{insee}', encodeURIComponent(c.code_insee)), 'RNE', f));
    },
    async gpu(c) {
      const commune = await lireJson(`${gpu}/municipality?insee=${encodeURIComponent(c.code_insee)}`, 'Géoportail de l’Urbanisme', f);
      let zone = null;
      if (c.latitude !== null && c.longitude !== null && commune?.features?.[0]?.properties?.is_rnu !== true) {
        const geom = JSON.stringify({ type: 'Point', coordinates: [Number(c.longitude), Number(c.latitude)] });
        zone = await lireJson(`${gpu}/zone-urba?geom=${encodeURIComponent(geom)}`, 'Géoportail de l’Urbanisme', f);
      }
      return normaliserGpu(commune, zone);
    },
    async zoneAuPoint({ latitude, longitude }) {
      const geom = JSON.stringify({ type: 'Point', coordinates: [Number(longitude), Number(latitude)] });
      return normaliserZone(await lireJson(`${gpu}/zone-urba?geom=${encodeURIComponent(geom)}`, 'Géoportail de l’Urbanisme', f));
    },
  };
}
