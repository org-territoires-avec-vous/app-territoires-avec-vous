// Jeu de démonstration de la RECETTE (demande du porteur, 19 décembre 2026) :
// actualités, manifestations, signalements, idées et objets trouvés dans les communes ouvertes,
// et publications de l’intercommunalité, pour voir l’application « habitée ».
//
//   DATABASE_MIGRATOR_URL=… node scripts/donnees-demo.js [ajouter|retirer]
//
// ⛔ Refuse toute base qui n’est pas la recette (app.environnement()).
// Rejouable : chaque ligne a un identifiant DÉTERMINISTE (« demo:<clé> »),
// insérée avec ON CONFLICT DO NOTHING ; « retirer » supprime exactement ces
// lignes, rien d’autre. Les dates sont relatives au jour du passage.
// Contenu générique et fictif : aucun nom de personne, aucun contact.
// Photos des actualités et des objets trouvés : rattachées par le service au démarrage suivant
// (lui seul a les clés du stockage, lib/demo.js) ; le workflow le redémarre.
import { createHash, randomBytes } from 'node:crypto';
import { creerPool, withContext } from '../db/contexte.js';
import { idDemo, communesDemo, actusDemo, objetsDemo, hasard, piocher, JEUX_DEMO } from '../lib/demo.js';

const action = process.argv[2] ?? 'ajouter';
const url = process.env.DATABASE_MIGRATOR_URL;
if (!url || !['ajouter', 'retirer'].includes(action)) {
  console.error('usage : DATABASE_MIGRATOR_URL=… node scripts/donnees-demo.js [ajouter|retirer]');
  process.exit(2);
}

const JOUR = 86_400_000;
const ilYa = (j, h = 10) => new Date(Date.now() - j * JOUR + (h - 10) * 3_600_000);
const dans = (j, h) => { const d = new Date(Date.now() + j * JOUR); d.setUTCHours(h - 1, 0, 0, 0); return d; };

// ---------------------------------------------------------------------------
// Contenus : trois jeux de commune (A, B, C) et un jeu d’intercommunalité.
// Les communes sans jeu piochent dans les trois, plus EVENEMENTS.P (piocher).
// ---------------------------------------------------------------------------
const ACTUS = {
  A: [
    ['Travaux de réfection de la rue principale', 'Les travaux de réfection de la chaussée de la rue principale débuteront lundi pour trois semaines. La circulation sera alternée par feux tricolores entre 8 h et 17 h. Merci de votre compréhension.', 2],
    ['Fermeture exceptionnelle de la mairie', 'Le secrétariat de mairie sera exceptionnellement fermé vendredi. Pour toute urgence, contactez l’élu d’astreinte au numéro affiché sur la porte de la mairie.', 4],
    ['Distribution des colis de Noël aux aînés', 'Les membres du CCAS distribueront les colis de Noël aux habitants de plus de 70 ans samedi matin. Si vous êtes absent, votre colis vous attendra en mairie jusqu’au 10 janvier.', 9],
    ['Collecte des sapins après les fêtes', 'Un point de collecte des sapins naturels sera ouvert sur le parking de la salle polyvalente du 2 au 16 janvier. Les sapins doivent être déposés sans décoration, sans sac ni pied.', 15],
  ],
  B: [
    ['Nouveaux horaires de l’agence postale communale', 'À compter du 5 janvier, l’agence postale communale vous accueille du mardi au samedi de 9 h à 12 h. Les colis en instance restent disponibles pendant quinze jours.', 1],
    ['Élagage le long des voies communales', 'Une campagne d’élagage aura lieu la semaine prochaine sur les chemins ruraux. Des ralentissements sont à prévoir. Les riverains sont invités à ne pas stationner sur les accotements.', 6],
    ['Inscriptions sur les listes électorales', 'Pensez à vérifier votre inscription sur les listes électorales. Les nouveaux habitants peuvent s’inscrire en mairie ou en ligne sur service-public.fr.', 12],
  ],
  C: [
    ['Un marché de producteurs au cœur du bourg', 'Producteurs et artisans vous attendent samedi matin : pain, fromages, légumes, miel et créations locales. Le stationnement sera interdit sur la place dès 6 h.', 1],
    ['École de musique : portes ouvertes', 'Découvrez les instruments et rencontrez les professeurs lors d’une matinée portes ouvertes. Quelques places restent disponibles pour une inscription en cours d’année.', 5],
    ['Abords de l’école : vitesse limitée à 30 km/h', 'La vitesse est désormais limitée à 30 km/h aux abords de l’école et un stationnement pour vélos a été installé près de l’entrée. Merci de redoubler de prudence.', 11],
  ],
  T: [
    ['Nouveau calendrier de collecte des déchets 2027', 'Le calendrier de collecte 2027 est disponible. Les jours de passage changent dans plusieurs communes à partir du 1er janvier : consultez l’écran Déchets de votre application pour connaître les vôtres.', 3],
    ['Horaires d’hiver des déchetteries', 'Les déchetteries du territoire passent aux horaires d’hiver. Pensez à vérifier les jours et heures d’ouverture de votre déchetterie avant de vous déplacer.', 8],
    ['Le réseau des médiathèques fête ses dix ans', 'Animations, lectures et ateliers sont proposés tout au long du mois de janvier dans les médiathèques du réseau intercommunal. Programme complet à l’accueil de chaque médiathèque.', 14],
  ],
};

const EVENEMENTS = {
  A: [
    ['Vœux du maire', 'Le maire et le conseil municipal vous convient à la cérémonie des vœux, suivie du verre de l’amitié.', 'Salle polyvalente', 14, 18, 20],
    ['Repas des aînés', 'Le traditionnel repas offert aux aînés de la commune. Inscription en mairie avant le 10 janvier.', 'Salle polyvalente', 24, 12, 17],
    ['Marché de producteurs', 'Fruits, légumes, fromages et produits locaux sur la place de l’église.', 'Place de l’église', 6, 9, 13],
  ],
  B: [
    ['Galette des rois du comité des fêtes', 'Le comité des fêtes partage la galette avec tous les habitants. Entrée libre.', 'Salle des fêtes', 17, 15, 18],
    ['Concert de la chorale', 'Concert de Noël de la chorale intercommunale, au profit d’une association locale.', 'Église', 3, 20, 22],
  ],
  C: [
    ['Visite guidée du patrimoine', 'Une heure de promenade commentée dans le bourg, à la découverte de son histoire. Gratuit, sans inscription.', 'Place de l’église', 12, 15, 16],
    ['Loto des associations', 'Les associations de la commune organisent leur loto annuel. Buvette et restauration sur place.', 'Salle des fêtes', 19, 19, 23],
  ],
  // Réservé au tirage : une manifestation paraît dans l’agenda de tout le
  // territoire, vingt fois la même s’y verrait.
  P: [
    ['Bourse aux jouets et aux livres', 'Vendez, achetez, échangez jouets et livres en bon état. Entrée libre.', 'Salle polyvalente', 9, 9, 17],
    ['Randonnée pédestre', 'Deux parcours, 6 et 12 kilomètres, au départ du bourg. Boisson chaude offerte à l’arrivée.', 'Place de la mairie', 11, 9, 12],
    ['Soirée jeux de société', 'Petits et grands jeux pour tous les âges. Apportez vos préférés !', 'Bibliothèque', 7, 19, 22],
    ['Théâtre amateur', 'La troupe locale présente sa nouvelle comédie en trois actes.', 'Salle des fêtes', 21, 20, 22],
    ['Concours de belote', 'Inscription des équipes sur place. Un lot pour chaque participant.', 'Salle des associations', 13, 14, 18],
    ['Matinée citoyenne de nettoyage', 'Gants et sacs fournis, petit déjeuner offert aux participants.', 'Devant la mairie', 25, 9, 12],
    ['Initiation aux gestes qui sauvent', 'Deux heures pour apprendre à alerter, masser et utiliser un défibrillateur.', 'Salle du conseil', 16, 10, 12],
    ['Café des parents', 'Un moment d’échange entre parents, autour d’un café.', 'École', 8, 9, 11],
    ['Exposition de photographies', 'Les photographes amateurs de la commune exposent leurs plus beaux clichés.', 'Mairie', 18, 10, 17],
    ['Repas dansant', 'Dîner et orchestre, sur réservation auprès du comité des fêtes.', 'Salle des fêtes', 27, 19, 23],
  ],
  T: [
    ['Forum de l’emploi et de la formation', 'Entreprises du territoire, organismes de formation et conseillers emploi réunis pour une journée de rencontres.', 'Gymnase intercommunal', 28, 9, 17],
    ['Atelier compostage', 'Apprenez à composter vos déchets de cuisine et de jardin. Un composteur est offert aux participants inscrits.', 'Jardin pédagogique', 20, 14, 16],
  ],
};

// [catégorie (ordre MAT : 1 Voirie … 6 Bâtiment), description, statut, il y a (jours), réponse de la mairie]
const SIGNALEMENTS = {
  A: [
    [1, 'Nid-de-poule dangereux devant l’arrêt de car, côté école.', 'recu', 1, null],
    [2, 'Le lampadaire au bout de l’impasse ne s’allume plus depuis une semaine.', 'en_cours', 5, 'Merci pour votre signalement. L’intervention de l’entreprise d’éclairage est programmée la semaine prochaine.'],
    [3, 'Dépôt sauvage de gravats derrière le terrain de sport.', 'resolu', 12, 'Les gravats ont été enlevés par les agents techniques. Merci de votre vigilance.'],
    [5, 'Branches cassées au-dessus du chemin piéton après le coup de vent.', 'recu', 0, null],
    [4, 'Panneau « Stop » tourné vers le fossé au carrefour de la route de la gare.', 'rejete', 20, 'Ce carrefour relève de la route départementale : votre signalement a été transmis au Département.'],
  ],
  B: [
    [1, 'Affaissement de la chaussée à l’entrée du lotissement.', 'en_cours', 3, 'Le service voirie est passé constater ; des travaux seront réalisés dès que la météo le permettra.'],
    [6, 'Une gouttière de la salle des fêtes est décrochée et fuit sur l’entrée.', 'recu', 2, null],
    [3, 'Poubelle publique pleine et renversée près de l’aire de jeux.', 'resolu', 9, 'La poubelle a été vidée et refixée.'],
  ],
  C: [
    [2, 'Deux lampadaires clignotent toute la nuit près de la place.', 'en_cours', 4, 'L’entreprise d’éclairage est prévenue et interviendra cette semaine.'],
    [1, 'Pavés descellés sur le trottoir, une personne a failli tomber.', 'recu', 1, null],
    [5, 'Haie qui déborde sur la piste cyclable.', 'resolu', 10, 'La haie a été taillée. Merci pour votre signalement.'],
  ],
};

// [catégorie, texte, statut, commentaire de la mairie, votes, il y a (jours)]
const IDEES = {
  A: [
    ['environnement', 'Installer des récupérateurs d’eau de pluie sur les bâtiments communaux pour arroser les massifs.', 'etude', 'Un chiffrage est en cours pour la mairie et l’école.', 14, 30],
    ['voirie', 'Créer un cheminement piéton sécurisé entre le bourg et l’école.', 'retenue', 'Ce projet est inscrit au budget de l’an prochain.', 27, 45],
    ['animations', 'Organiser une fête de la musique sur la place du village.', null, null, 9, 6],
    ['enfance', 'Ajouter un jeu pour les plus petits à l’aire de jeux.', null, null, 5, 3],
    ['services', 'Proposer une boîte à livres devant la mairie.', 'non_retenue', 'Une boîte à livres existe déjà à côté de la salle polyvalente.', 3, 60],
  ],
  B: [
    ['environnement', 'Planter une haie champêtre le long du chemin de randonnée.', 'etude', 'Nous étudions une plantation avec l’aide du programme de l’intercommunalité.', 11, 20],
    ['animations', 'Relancer un vide-greniers au printemps.', null, null, 18, 8],
    ['application', 'Pouvoir recevoir une alerte quand la route est coupée pour travaux.', null, null, 7, 2],
  ],
  C: [
    ['voirie', 'Ajouter des arceaux à vélos près des commerces.', 'retenue', 'Six arceaux seront posés au printemps.', 21, 25],
    ['animations', 'Proposer un cinéma en plein air l’été.', 'etude', 'Nous cherchons un prestataire et une date.', 16, 14],
    ['environnement', 'Créer un jardin partagé.', null, null, 8, 4],
  ],
};

// Objets trouvés (décision 0091) : [objet, lieu, il y a (jours), rendu]
const OBJETS = {
  A: [
    ['Trousseau de clés avec porte-clés', 'Place de l’église', 2, false],
    ['Vélo d’enfant', 'Aire de jeux', 9, false],
    ['Paire de lunettes', 'Salle polyvalente', 16, false],
    ['Téléphone portable', 'Parking de la mairie', 21, true],
  ],
  B: [
    ['Doudou lapin', 'Devant l’école', 1, false],
    ['Parapluie', 'Salle des fêtes', 6, false],
    ['Clé de voiture', 'Arrêt de car', 13, false],
    ['Sac à dos', 'Terrain de sport', 25, true],
  ],
  C: [
    ['Montre', 'Terrain de sport', 3, false],
    ['Casque de vélo', 'Piste cyclable', 7, false],
    ['Écharpe en laine', 'Place du marché', 11, false],
    ['Boucle d’oreille', null, 30, true],
  ],
};

// ---------------------------------------------------------------------------

const SOURCES = { actu: ACTUS, evt: EVENEMENTS, sig: SIGNALEMENTS, idee: IDEES, objet: OBJETS };

const pool = creerPool(url);
try {
  const bilan = await withContext(pool, { role: 'super_admin' }, async (q) => {
    const { rows: [{ env }] } = await q.query('SELECT app.environnement() AS env');
    if (env !== 'recette') throw new Error(`base « ${env ?? 'sans environnement'} » : le jeu de démonstration ne va qu’en recette`);

    const communes = await communesDemo(q);
    if (!communes.length) throw new Error('aucune commune ouverte (active ou en arrivée) en recette');
    const territoire = communes[0].territoire_id;
    const { rows: toutes } = await q.query('SELECT c.slug FROM commune c JOIN territoire t ON t.id = c.territoire_id WHERE c.fictive AND t.fictif');

    // Fonds commun : « A-0 » → contenu, pour les communes sans jeu.
    const fonds = (source, jeux) => new Map(jeux.flatMap((j) => source[j].map((x, i) => [`${j}-${i}`, x])));
    const FONDS = {
      actu: fonds(ACTUS, JEUX_DEMO), evt: fonds(EVENEMENTS, [...JEUX_DEMO, 'P']),
      sig: fonds(SIGNALEMENTS, JEUX_DEMO), idee: fonds(IDEES, JEUX_DEMO), objet: fonds(OBJETS, JEUX_DEMO),
    };
    // Contenus d’une commune : [clé, contenu]. Les dates des communes sans jeu
    // sont décalées de quelques jours, pour ne pas tomber toutes le même jour.
    const contenus = (genre, c, k) => (c.jeu
      ? { decalage: 0, liste: [...fonds({ [c.jeu]: SOURCES[genre][c.jeu] }, [c.jeu])].map(([code, x]) => [`${genre}:${code.replace('-', ':')}`, x]) }
      : {
        decalage: hasard(`${c.slug}:jours`, genre === 'evt' ? 15 : 4),
        liste: piocher(c.slug, FONDS[genre].keys(), k).map((code) => [`${genre}:${c.slug}:${code}`, FONDS[genre].get(code)]),
      });

    if (action === 'retirer') {
      const actus = await actusDemo(q);
      const cles = (genre, source) => [
        ...Object.entries(source).flatMap(([j, l]) => l.map((_, i) => `${genre}:${j}:${i}`)),
        ...toutes.flatMap(({ slug }) => [...FONDS[genre].keys()].map((code) => `${genre}:${slug}:${code}`)),
      ].map(idDemo);
      const ids = [...actus.map((a) => a.id), ...cles('evt', EVENEMENTS)];
      const sig = cles('sig', SIGNALEMENTS);
      const ide = cles('idee', IDEES);
      const p = await q.query('DELETE FROM publication WHERE id = ANY($1::uuid[])', [ids]);
      const s = await q.query('DELETE FROM signalement WHERE id = ANY($1::uuid[])', [sig]);
      const d = await q.query('DELETE FROM idee WHERE id = ANY($1::uuid[])', [ide]);
      const o = await q.query('DELETE FROM objet_trouve WHERE id = ANY($1::uuid[])', [cles('objet', OBJETS)]);
      // Médias des photos (les objets restent au stockage : même clé au prochain ajout).
      await q.query('DELETE FROM media WHERE id = ANY($1::uuid[])', [[...actus, ...await objetsDemo(q)].map((a) => a.media)]);
      return `retiré : ${p.rowCount} publication(s), ${s.rowCount} signalement(s), ${d.rowCount} idée(s), ${o.rowCount} objet(s) trouvé(s)`;
    }

    let n = { pub: 0, sig: 0, idee: 0, objet: 0 };
    const publier = async (cle, commune, type, [titre, corps, a, b, c, d]) => {
      const evt = type === 'evenement';
      const r = await q.query(
        `INSERT INTO publication (id, territoire_id, commune_id, canal, type, titre, corps, debut, fin, lieu, statut, publie_le)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'publiee', $11) ON CONFLICT (id) DO NOTHING`,
        [idDemo(cle), territoire, commune, commune ? 'commune' : 'territoire', type, titre, corps,
          evt ? dans(b, c) : null, evt ? dans(b, d) : null, evt ? a : null, evt ? ilYa(2) : ilYa(a)],
      );
      n.pub += r.rowCount;
    };

    for (const c of communes) {
      const actus = contenus('actu', c, 3);
      for (const [cle, [t, x, jours]] of actus.liste) await publier(cle, c.id, 'actualite', [t, x, jours + actus.decalage]);
      const evts = contenus('evt', c, 2);
      for (const [cle, [t, x, lieu, jours, h1, h2]] of evts.liste) await publier(cle, c.id, 'evenement', [t, x, lieu, jours + evts.decalage, h1, h2]);

      const { rows: cats } = await q.query('SELECT id, ordre FROM signalement_categorie WHERE commune_id = $1 ORDER BY ordre', [c.id]);
      for (const [i, [cle, [ordre, description, statut, jours, reponse]]] of contenus('sig', c, 3).liste.entries()) {
        const cat = cats.find((k) => k.ordre === ordre) ?? cats[0];
        if (!cat) break;
        const id = idDemo(cle);
        // Position : autour de la mairie, décalée de quelques centaines de mètres.
        const lat = c.lat == null ? null : c.lat + ((i % 3) - 1) * 0.003 + 0.001 * i;
        const lon = c.lon == null ? null : c.lon + (((i + 1) % 3) - 1) * 0.004;
        const cree = ilYa(jours, 9 + i);
        const clos = ['resolu', 'rejete'].includes(statut) ? ilYa(Math.max(jours - 2, 0)) : null;
        const r = await q.query(
          `INSERT INTO signalement (id, territoire_id, commune_id, categorie_id, description, latitude, longitude,
                                    statut, suivi_jeton_hash, cree_le, clos_le)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (id) DO NOTHING`,
          [id, territoire, c.id, cat.id, description, lat, lon, statut,
            createHash('sha256').update(randomBytes(32)).digest(), cree, clos],
        );
        if (r.rowCount && statut !== 'recu') {
          await q.query(
            `INSERT INTO signalement_evenement (signalement_id, territoire_id, commune_id, statut, reponse, le)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [id, territoire, c.id, statut, reponse, clos ?? ilYa(Math.max(jours - 1, 0))],
          );
        }
        n.sig += r.rowCount;
      }

      for (const [cle, [categorie, texte, statut, commentaire, votes, jours]] of contenus('idee', c, 3).liste) {
        const r = await q.query(
          `INSERT INTO idee (id, territoire_id, commune_id, texte, categorie, statut, commentaire, votes, cree_le)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (id) DO NOTHING`,
          [idDemo(cle), territoire, c.id, texte, categorie, statut, commentaire, votes, ilYa(jours)],
        );
        n.idee += r.rowCount;
      }

      const objets = contenus('objet', c, 4);
      for (const [cle, [nom, lieu, jours, rendu]] of objets.liste) {
        const r = await q.query(
          `INSERT INTO objet_trouve (id, territoire_id, commune_id, nom, lieu, trouve_le, rendu)
           VALUES ($1, $2, $3, $4, $5, ($6::timestamptz AT TIME ZONE 'Europe/Paris')::date, $7) ON CONFLICT (id) DO NOTHING`,
          [idDemo(cle), territoire, c.id, nom, lieu, ilYa(jours + objets.decalage), rendu],
        );
        n.objet += r.rowCount;
      }
    }
    // Intercommunalité : sans cible, la publication vaut pour toutes les communes.
    for (const [i, x] of ACTUS.T.entries()) await publier(`actu:T:${i}`, null, 'actualite', x);
    for (const [i, x] of EVENEMENTS.T.entries()) await publier(`evt:T:${i}`, null, 'evenement', x);

    return `ajouté dans ${communes.length} commune(s) (${communes.map((c) => c.nom).join(', ')}) + intercommunalité : `
      + `${n.pub} publication(s), ${n.sig} signalement(s), ${n.idee} idée(s), ${n.objet} objet(s) trouvé(s) (déjà présentes : ignorées)`;
  });
  console.log(`données de démonstration — ${bilan}`);
} catch (e) {
  console.error(`::error::données de démonstration : ${e.message}`);
  process.exitCode = 1;
} finally {
  await pool.fermer();
}
