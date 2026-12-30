// Jeu de données du cloisonnement (T02) : 2 territoires, 3 communes fictives,
// une ligne par table métier et par commune (par territoire pour les données
// du territoire). Écrit d’après docs/schema.sql, AVANT le schéma : T03 doit le
// rendre chargeable sans le modifier sur le fond.
//
//   T1 ── A, B        T2 ── C
//
// A et B partagent un territoire : c’est le cas le plus dangereux (même
// territoire_id, seule commune_id les sépare). C vérifie l’étanchéité entre
// territoires.
//
// Chargé par tav_app en contexte super_admin, dans une transaction annulée à la
// fin : aucune donnée ne reste en base, et le propriétaire n’intervient jamais.

// UUID déterministes, lisibles dans un message d’échec.
const uid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const json = (v) => JSON.stringify(v);

export const TERRITOIRES = {
  T1: { id: uid(1), siren: '999000001', nom: 'Territoire fictif 1' },
  T2: { id: uid(2), siren: '999000002', nom: 'Territoire fictif 2' },
};

export const COMMUNES = {
  A: { id: uid(11), territoire: 'T1', insee: '99001', nom: 'Commune fictive A', slug: 'commune-fictive-a', n: 1 },
  B: { id: uid(12), territoire: 'T1', insee: '99002', nom: 'Commune fictive B', slug: 'commune-fictive-b', n: 2 },
  C: { id: uid(13), territoire: 'T2', insee: '99003', nom: 'Commune fictive C', slug: 'commune-fictive-c', n: 3 },
};

// Un administrateur par commune (porteur des lignes qui exigent un auteur).
export const ADMINS = Object.fromEntries(Object.entries(COMMUNES).map(([k, c]) => [k, uid(100 + c.n)]));

const t = (k) => TERRITOIRES[COMMUNES[k].territoire].id;
const c = (k) => COMMUNES[k].id;
const n = (k) => COMMUNES[k].n;
const id = (base, k) => uid(base + n(k));

// Référentiels de la plateforme (sans RLS, sans commune) : nécessaires aux FK.
export const REFERENTIELS = [
  { table: 'palette_couleur', valeurs: { code: 'essai-cloisonnement', libelle: 'Palette d’essai', jetons: json({ principale: '#1d4ed8' }) } },
  { table: 'module', valeurs: { code: 'essai-cloisonnement', libelle: 'Module d’essai' } },
  ...Object.keys(COMMUNES).map((k) => ({
    table: 'utilisateur',
    valeurs: { id: ADMINS[k], email: `admin-${k.toLowerCase()}@essai.invalid`, nom: `Admin ${k}` },
  })),
];

// Tables métier. Pour chacune :
//   colCommune / colTerritoire : colonnes qui portent la commune et le territoire ;
//   portee : 'commune' (une ligne par commune) ou 'territoire' (une par territoire) ;
//   lectureTerritoire : la lecture dans le même territoire est voulue (BF-35 : la
//     liste des communes du territoire), la lecture d’un autre territoire reste interdite ;
//   ligne(k) : la ligne de la commune (ou du territoire) k.
export const TABLES = [
  {
    table: 'territoire', colTerritoire: 'id', portee: 'territoire',
    ligne: (k) => ({ id: TERRITOIRES[k].id, siren: TERRITOIRES[k].siren, nom: TERRITOIRES[k].nom, fictif: true }),
  },
  {
    table: 'commune', colCommune: 'id', colTerritoire: 'territoire_id', portee: 'commune', lectureTerritoire: true,
    ligne: (k) => ({
      id: c(k), territoire_id: t(k), code_insee: COMMUNES[k].insee, nom: COMMUNES[k].nom,
      slug: COMMUNES[k].slug, fictive: true,
    }),
  },
  {
    table: 'domaine', portee: 'commune',
    ligne: (k) => ({ hote: 'essai.invalid', chemin: `/${COMMUNES[k].slug}/`, territoire_id: t(k), commune_id: c(k), type: 'provisoire' }),
  },
  {
    table: 'role_attribution', portee: 'commune',
    ligne: (k) => ({ id: id(200, k), utilisateur_id: ADMINS[k], role: 'admin_commune', territoire_id: t(k), commune_id: c(k) }),
  },
  {
    table: 'journal_admin', portee: 'commune', auteur: 'utilisateur_id',
    ligne: (k) => ({ territoire_id: t(k), commune_id: c(k), utilisateur_id: ADMINS[k], role: 'admin_commune', action: 'essai.cloisonnement' }),
  },
  {
    table: 'commune_identite', portee: 'commune',
    ligne: (k) => ({ commune_id: c(k), territoire_id: t(k), nom_app: `${COMMUNES[k].nom} Avec Toi`, nom_court: `Commune ${k}`, palette: 'essai-cloisonnement' }),
  },
  {
    table: 'commune_fiche', portee: 'commune',
    ligne: (k) => ({ commune_id: c(k), territoire_id: t(k), adresse_mairie: `Mairie ${k}` }),
  },
  {
    table: 'commune_module', portee: 'commune',
    ligne: (k) => ({ commune_id: c(k), territoire_id: t(k), module: 'essai-cloisonnement', ordre: 1 }),
  },
  {
    table: 'tuile', portee: 'commune',
    ligne: (k) => ({ id: id(300, k), territoire_id: t(k), commune_id: c(k), module: 'essai-cloisonnement', zone: 'accueil', ordre: 1 }),
  },
  {
    table: 'media', portee: 'commune',
    ligne: (k) => ({
      id: id(400, k), territoire_id: t(k), commune_id: c(k),
      cle_objet: `t/essai/c/${COMMUNES[k].insee}/essai.webp`, type_mime: 'image/webp', taille_octets: 1,
    }),
  },
  {
    table: 'publication', portee: 'commune',
    ligne: (k) => ({ id: id(500, k), territoire_id: t(k), commune_id: c(k), canal: 'commune', type: 'actualite', titre: `Actu ${k}`, corps: 'Essai', statut: 'publiee' }),
  },
  {
    // Publication du territoire (commune_id NULL) : support des cibles et relais.
    table: 'publication', portee: 'territoire', support: true,
    ligne: (k) => ({ id: uid(510 + Number(k.slice(1))), territoire_id: TERRITOIRES[k].id, canal: 'territoire', type: 'actualite', titre: `Actu ${k}`, corps: 'Essai', statut: 'publiee' }),
  },
  {
    table: 'publication_cible', portee: 'commune',
    ligne: (k) => ({ publication_id: uid(510 + Number(COMMUNES[k].territoire.slice(1))), territoire_id: t(k), commune_id: c(k) }),
  },
  {
    table: 'publication_relai', portee: 'commune',
    ligne: (k) => ({ publication_id: uid(510 + Number(COMMUNES[k].territoire.slice(1))), territoire_id: t(k), commune_id: c(k) }),
  },
  {
    table: 'idee', portee: 'commune',
    ligne: (k) => ({ id: id(1500, k), territoire_id: t(k), commune_id: c(k), texte: `Idée ${k}`, categorie: 'autre' }),
  },
  {
    table: 'notification_destinataire', portee: 'commune',
    ligne: (k) => ({ id: id(1590, k), territoire_id: t(k), commune_id: c(k), email: `agent-${k.toLowerCase()}@essai.invalid` }),
  },
  {
    table: 'commune_preference', portee: 'commune',
    ligne: (k) => ({ commune_id: c(k), territoire_id: t(k) }),
  },
  {
    table: 'push_abonnement', portee: 'commune',
    ligne: (k) => ({ id: id(600, k), territoire_id: t(k), commune_id: c(k), endpoint: `https://push.essai.invalid/${k}`, cle_p256dh: 'essai', cle_auth: 'essai' }),
  },
  {
    table: 'signalement_categorie', portee: 'commune',
    ligne: (k) => ({ id: id(700, k), territoire_id: t(k), commune_id: c(k), libelle: 'Voirie', ordre: 1 }),
  },
  {
    table: 'signalement', portee: 'commune',
    ligne: (k) => ({ id: id(800, k), territoire_id: t(k), commune_id: c(k), categorie_id: id(700, k), description: 'Essai' }),
  },
  {
    table: 'signalement_evenement', portee: 'commune',
    ligne: (k) => ({ signalement_id: id(800, k), territoire_id: t(k), commune_id: c(k), reponse: 'Essai' }),
  },
  {
    table: 'faq_entree', portee: 'commune',
    ligne: (k) => ({ id: id(900, k), territoire_id: t(k), commune_id: c(k), question: 'Essai ?', reponse: 'Essai.', source: 'saisie' }),
  },
  {
    // Propositions de partage de la FAQ (T28) : créées par la mairie, traitées par l’intercommunalité.
    table: 'faq_proposition', portee: 'commune',
    ligne: (k) => ({ id: id(1900, k), territoire_id: t(k), commune_id: c(k), faq_id: id(900, k), question: 'Essai ?', reponse: 'Essai.' }),
  },
  {
    // Preuve d’acceptation du contrat (décision 0095) : ni modifiable, ni supprimable.
    table: 'contrat_accepte', portee: 'commune',
    ligne: (k) => ({
      id: id(3100, k), territoire_id: t(k), commune_id: c(k), version: '0', projet: true, exploitant: 'Essai', texte: 'Essai',
      empreinte: '6eadea55976ebb0dd97719e84e33252e47e0855568ff6cb93963d0a983b4de03', nom: 'Camille Essai', qualite: 'maire', email: 'essai@essai.invalid', utilisateur_id: ADMINS[k],
    }),
  },
  {
    table: 'arrivee_etape', portee: 'commune',
    ligne: (k) => ({ commune_id: c(k), territoire_id: t(k), etape: 'documents' }),
  },
  {
    table: 'commune_arrivee', portee: 'commune',
    ligne: (k) => ({ commune_id: c(k), territoire_id: t(k), lancement_le: '2027-03-01' }),
  },
  {
    table: 'commune_installation', portee: 'commune',
    ligne: (k) => ({ commune_id: c(k), territoire_id: t(k), nombre: 3 }),
  },
  {
    table: 'mel_arbre', portee: 'commune',
    ligne: (k) => ({ commune_id: c(k), territoire_id: t(k), arbre: json({ essai: true }) }),
  },
  {
    table: 'mel_question', portee: 'commune',
    ligne: (k) => ({ id: id(1000, k), territoire_id: t(k), commune_id: c(k), question: 'Essai ?', origine: 'aucune' }),
  },
  {
    table: 'plu_regle', portee: 'commune',
    ligne: (k) => ({ id: id(1100, k), territoire_id: t(k), commune_id: c(k), zone: 'UA', regles: json({}), document_url: 'https://essai.invalid/plu.pdf', approuve_le: '2020-01-01' }),
  },
  {
    table: 'statistique_jour', portee: 'commune',
    ligne: (k) => ({ territoire_id: t(k), commune_id: c(k), jour: '2026-01-01', cle: 'ouverture', valeur: 1 }),
  },
  {
    table: 'anomalie', portee: 'commune', auteur: 'auteur_id',
    ligne: (k) => ({ id: id(1200, k), territoire_id: t(k), commune_id: c(k), auteur_id: ADMINS[k], type: 'bug', page: '/', description: 'Essai' }),
  },
  {
    table: 'dechetterie', portee: 'territoire', lectureTerritoire: true,
    ligne: (k) => ({
      id: uid(1300 + Number(k.slice(1))), territoire_id: TERRITOIRES[k].id, nom: `Déchetterie ${k}`, adresse: 'Essai',
      latitude: 47.8, longitude: 1.7, horaires_ete: json([]), horaires_hiver: json([]), bascule_ete: '04-01', bascule_hiver: '10-01',
    }),
  },
  {
    table: 'dechetterie_fermeture', portee: 'territoire', lectureTerritoire: true,
    ligne: (k) => ({ id: uid(1400 + Number(k.slice(1))), dechetterie_id: uid(1300 + Number(k.slice(1))), territoire_id: TERRITOIRES[k].id, du: '2026-12-25', au: '2026-12-25', motif: 'Essai' }),
  },
  {
    // Services intercommunaux (T26) : écrits et lus par l’intercommunalité seule.
    table: 'service_territoire', portee: 'territoire',
    ligne: (k) => ({ id: uid(1600 + Number(k.slice(1))), territoire_id: TERRITOIRES[k].id, nom: `Service ${k}`, categorie: 'autre', description: 'Essai' }),
  },
  {
    table: 'service_lieu', portee: 'territoire',
    ligne: (k) => ({ id: uid(1700 + Number(k.slice(1))), service_id: uid(1600 + Number(k.slice(1))), territoire_id: TERRITOIRES[k].id, libelle: 'Essai', ordre: 1 }),
  },
  {
    table: 'service_cible', portee: 'commune',
    ligne: (k) => ({ service_id: uid(1600 + Number(COMMUNES[k].territoire.slice(1))), territoire_id: t(k), commune_id: c(k) }),
  },
  {
    // Marchés (T27) : écrits par la mairie, lus par l’habitant par une fonction d’entrée.
    table: 'marche', portee: 'commune',
    ligne: (k) => ({ id: id(1800, k), territoire_id: t(k), commune_id: c(k), nom: `Marché ${k}`, lieu: 'Place', jours: [6], heure_debut: '08:00', heure_fin: '12:00' }),
  },
  {
    // Objets trouvés (décision 0091) : écrits et lus dans la commune seule.
    table: 'objet_trouve', portee: 'commune',
    ligne: (k) => ({ id: id(2900, k), territoire_id: t(k), commune_id: c(k), nom: `Objet ${k}`, trouve_le: '2026-01-05' }),
  },
  {
    table: 'marche_annulation', portee: 'commune',
    ligne: (k) => ({ marche_id: id(1800, k), territoire_id: t(k), commune_id: c(k), date: '2030-01-05', motif: 'Essai' }),
  },
  {
    // Carburants (T29) : le nom d’une station, saisi par l’intercommunalité pour
    // son territoire (clé : territoire et identifiant de la station, pas d’id).
    table: 'carburant_nom', portee: 'territoire',
    ligne: (k) => ({ territoire_id: TERRITOIRES[k].id, station_id: '99000001', nom: `Station ${k}` }),
    neuve: () => ({ station_id: '99009999' }),
  },
  {
    // Sorties autour de nous (décision 0072) : les agendas suivis par
    // l’intercommunalité, et leurs événements (écrits par la tâche seule).
    table: 'sortie_agenda', portee: 'territoire',
    ligne: (k) => ({ id: uid(2200 + Number(k.slice(1))), territoire_id: TERRITOIRES[k].id, agenda: `9900${k.slice(1)}`, nom: `Agenda ${k}` }),
    neuve: () => ({ agenda: '99009999' }),
  },
  {
    table: 'sortie', portee: 'territoire',
    ligne: (k) => ({ territoire_id: TERRITOIRES[k].id, agenda_id: uid(2200 + Number(k.slice(1))), uid: `essai-${k}`, titre: 'Essai', cle: '2030-01-05|essai',
      debut: '2030-01-05T10:00:00Z', latitude: 47.8, longitude: 1.7, lien: 'https://openagenda.com/agendas/1/events/1' }),
    neuve: () => ({ uid: 'essai-neuve' }),
  },
  {
    // Bus et trains (T30) : le choix d’affichage d’un arrêt, fait par la mairie
    // pour SA commune (clé : commune, source, arrêt ; pas d’id).
    table: 'transport_choix', portee: 'commune',
    ligne: (k) => ({ territoire_id: t(k), commune_id: c(k), source: 'remi', arret_id: `ESSAI:StopPlace:${k}`, affiche: true }),
    neuve: () => ({ arret_id: 'ESSAI:StopPlace:neuve' }),
  },
  {
    // Annuaire (T31) : fiches lues au site de la commune ou dans Sirene,
    // écrites par l’import seul ; masques posés par la mairie.
    table: 'annuaire_fiche', portee: 'commune',
    ligne: (k) => ({ territoire_id: t(k), commune_id: c(k), genre: 'association', cle: `nom:essai ${k.toLowerCase()}`, nom: `Essai ${k}`, source: 'site_commune' }),
    neuve: () => ({ cle: 'nom:essai neuve' }),
  },
  {
    table: 'annuaire_masque', portee: 'commune',
    ligne: (k) => ({ territoire_id: t(k), commune_id: c(k), genre: 'entreprise', cle: `siret:9900000000000${k.length}`, nom: `Essai ${k}`, motif: 'essai' }),
    neuve: () => ({ cle: 'siret:99000000009999' }),
  },
  {
    // T31, seconde partie : ce qu’un intéressé a ajouté, ses demandes (codes),
    // le journal de ses gestes pour la mairie.
    table: 'annuaire_complement', portee: 'commune',
    ligne: (k) => ({ territoire_id: t(k), commune_id: c(k), genre: 'association', cle: `nom:essai ${k.toLowerCase()}`, identifiant: 'W000000001', par_email: `asso-${k.toLowerCase()}@essai.invalid` }),
    neuve: () => ({ cle: 'nom:essai neuve' }),
  },
  {
    table: 'annuaire_demande', portee: 'commune',
    ligne: (k) => ({ territoire_id: t(k), commune_id: c(k), genre: 'association', cle: `nom:essai ${k.toLowerCase()}`, action: 'retirer', identifiant: 'W000000001',
      destination: 'asso@essai.invalid', demande_hash: Buffer.from(`demande-${k}`), code_hash: Buffer.from('code'), expire_le: new Date(Date.now() + 900_000) }),
    neuve: () => ({ demande_hash: Buffer.from('demande-neuve') }),
  },
  {
    table: 'annuaire_evenement', portee: 'commune',
    ligne: (k) => ({ territoire_id: t(k), commune_id: c(k), genre: 'association', cle: `nom:essai ${k.toLowerCase()}`, nom: `Essai ${k}`, action: 'completer', par_email: 'asso@essai.invalid' }),
  },
  {
    // Conseil municipal (T32) : élus, commissions et membres, saisis par la mairie.
    table: 'conseil_elu', portee: 'commune',
    ligne: (k) => ({ id: id(2100, k), territoire_id: t(k), commune_id: c(k), prenom: 'Camille', nom: `Essai ${k}`, fonction: 'Maire', source: 'mairie' }),
  },
  {
    table: 'conseil_commission', portee: 'commune',
    ligne: (k) => ({ id: id(2110, k), territoire_id: t(k), commune_id: c(k), nom: `Finances ${k}` }),
  },
  {
    table: 'conseil_membre', portee: 'commune',
    ligne: (k) => ({ commission_id: id(2110, k), elu_id: id(2100, k), territoire_id: t(k), commune_id: c(k), role: 'president' }),
    neuve: (k) => ({ role: 'membre', elu_id: id(2100, k), commission_id: id(2110, k) }),
  },
];

// Valeurs par défaut des descripteurs.
for (const d of TABLES) {
  d.colCommune ??= d.portee === 'commune' ? 'commune_id' : null;
  d.colTerritoire ??= 'territoire_id';
}

// Clés de portée de chaque ligne : A, B, C pour une table communale, T1, T2 sinon.
export function cles(d) {
  return d.portee === 'commune' ? Object.keys(COMMUNES) : Object.keys(TERRITOIRES);
}

// Territoire et commune d’une clé de portée.
export function porteeDe(k) {
  if (COMMUNES[k]) return { territoire: t(k), commune: c(k) };
  return { territoire: TERRITOIRES[k].id, commune: null };
}

// Les descripteurs qui définissent une table métier testée (hors lignes de support).
export const TABLES_METIER = TABLES.filter((d) => !d.support);

// Une ligne équivalente à celle de k, avec de nouvelles clés : sert à tenter un
// INSERT dans le périmètre de k depuis un autre contexte. Seul le refus RLS doit
// l’arrêter, jamais une contrainte d’unicité. L’auteur (d.auteur) est celui du
// contexte : la ligne n’est alors refusée que pour son périmètre.
export function ligneNeuve(d, k, utilisateur = null) {
  const v = { ...d.ligne(k) };
  if (d.auteur) v[d.auteur] = utilisateur;
  if ('id' in v && d.table !== 'commune' && d.table !== 'territoire') v.id = uid(9999);
  if (d.neuve) Object.assign(v, d.neuve(k));
  return v;
}
