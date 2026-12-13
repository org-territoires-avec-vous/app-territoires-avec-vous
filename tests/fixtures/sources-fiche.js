// Réponses FICTIVES des sources du préremplissage (T10), au format des API
// réelles : l’Annuaire sert ses champs composés en chaînes JSON, le RNE ses
// colonnes sous leurs libellés, le Géoportail de l’Urbanisme du GeoJSON.
// Aucune personne réelle, aucune adresse réelle (domaine .invalid).

export const ANNUAIRE = {
  total_count: 2,
  results: [
    {
      // Une mairie déléguée : ne doit pas être retenue.
      nom: 'Mairie déléguée fictive',
      pivot: JSON.stringify([{ type_service_local: 'mairie_deleguee', code_insee_commune: ['99601'] }]),
      adresse: JSON.stringify([{ type_adresse: 'Adresse', numero_voie: '9 rue Ailleurs', code_postal: '99600', nom_commune: 'Ailleurs' }]),
      telephone: JSON.stringify([{ valeur: '09 99 99 99 99' }]),
      adresse_courriel: 'deleguee@essai.invalid',
    },
    {
      nom: 'Mairie - Commune fictive',
      pivot: JSON.stringify([{ type_service_local: 'mairie', code_insee_commune: ['99601'] }]),
      adresse: JSON.stringify([
        { type_adresse: 'Adresse postale', numero_voie: 'BP 1', code_postal: '99600', nom_commune: 'Fictive' },
        { type_adresse: 'Adresse', numero_voie: '1 place de la Mairie', complement1: '', code_postal: '99600', nom_commune: 'Fictive' },
      ]),
      telephone: JSON.stringify([{ valeur: '01 00 00 00 01', description: '' }]),
      adresse_courriel: 'Mairie@essai.invalid',
      site_internet: JSON.stringify([{ libelle: '', valeur: 'https://www.commune-fictive.invalid/' }]),
      plage_ouverture: JSON.stringify([
        { nom_jour_debut: 'Lundi', nom_jour_fin: 'Vendredi', valeur_heure_debut_1: '08:30:00', valeur_heure_fin_1: '12:00:00',
          valeur_heure_debut_2: '14:00:00', valeur_heure_fin_2: '17:30:00', commentaire: '' },
        { nom_jour_debut: 'Samedi', nom_jour_fin: 'Samedi', valeur_heure_debut_1: '09:00:00', valeur_heure_fin_1: '12:00:00',
          valeur_heure_debut_2: '', valeur_heure_fin_2: '', commentaire: 'Sauf en août' },
      ]),
    },
  ],
};

export const RNE = {
  data: [
    { 'Code de la commune': '99601', 'Nom de l’élu': 'FICTIF', 'Prénom de l’élu': 'Conseiller', 'Libellé de la fonction': null, 'Date de naissance': '1970-01-01' },
    { 'Code de la commune': '99601', "Nom de l'élu": 'ESSAI', "Prénom de l'élu": 'Adjointe', 'Libellé de la fonction': '1er adjoint', 'Date de naissance': '1970-01-01' },
    { 'Code de la commune': '99601', "Nom de l'élu": 'EXEMPLE', "Prénom de l'élu": 'Maire', 'Libellé de la fonction': 'Maire', 'Date de naissance': '1970-01-01' },
  ],
  links: {},
};

export const GPU_COMMUNE = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Fictive', is_rnu: false, partition: 'DU_99601' } }] };
export const GPU_COMMUNE_RNU = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Fictive', is_rnu: true } }] };
export const GPU_ZONE = {
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: { libelle: 'UA', libelong: 'Zone urbaine ancienne', typezone: 'U', urlfic: 'https://essai.invalid/reglement-ua.pdf' } }],
};

// Sources injectables : toutes répondent, sauf celles qu’on fait tomber.
export function sourcesFictives({ enPanne = [], rnu = false, zones = {} } = {}) {
  const panne = (nom) => { throw new Error(`${nom} : HTTP 503`); };
  return {
    annuaire: async () => (enPanne.includes('annuaire') ? panne('annuaire') : (await import('../../lib/sources-fiche.js')).normaliserAnnuaire(ANNUAIRE)),
    rne: async () => (enPanne.includes('rne') ? panne('RNE') : (await import('../../lib/sources-fiche.js')).normaliserRne(RNE)),
    gpu: async () => (enPanne.includes('gpu') ? panne('Géoportail de l’Urbanisme')
      : (await import('../../lib/sources-fiche.js')).normaliserGpu(rnu ? GPU_COMMUNE_RNU : GPU_COMMUNE, rnu ? null : GPU_ZONE)),
    // Zone au point (T17) : `zones` associe « lat,lon » à une réponse GPU.
    zoneAuPoint: async (p) => (enPanne.includes('gpu') ? panne('Géoportail de l’Urbanisme')
      : (await import('../../lib/sources-fiche.js')).normaliserZone(zones[`${p.latitude},${p.longitude}`] ?? GPU_ZONE)),
  };
}

// Aucune source joignable (tests qui n’ont pas besoin du préremplissage).
export const sourcesHorsLigne = {
  annuaire: async () => { throw new Error('hors ligne'); },
  rne: async () => { throw new Error('hors ligne'); },
  gpu: async () => { throw new Error('hors ligne'); },
  zoneAuPoint: async () => { throw new Error('hors ligne'); },
};
