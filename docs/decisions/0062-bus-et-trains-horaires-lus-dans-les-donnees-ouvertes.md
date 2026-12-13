# 0062 — Bus et trains : les horaires se lisent dans les données ouvertes (GTFS), jamais dans les fiches

- **Statut** : accepté (13 décembre 2026)
- **Contexte** : le porteur veut les cars Rémi et les trains (Meung-sur-Loire, Beaugency) **sans recopier les fiches horaires**. MAT recopie ceux de la ligne 8 dans son code (`js/mat-widgets.js`) et fait lire le PDF de Rémi par une IA hors de France pour MEL : saisie à refaire à chaque changement de service, erreurs que personne ne voit. Le REMI était noté « abandonné, trop de cas différents » (`risques-et-questions.md`) : c’était vrai des fiches, pas des données.
- **Décision** :
  - **Deux sources ouvertes, au format GTFS**, lues par la plateforme une fois par jour (`lib/transports.js`, tâche horaire, rien à relire avant 20 h) :
    - Rémi (Région Centre-Val de Loire, éditeur JVMalin) : `fr.ftp.opendatasoft.com/centrevaldeloire/OKINAGTFS/GTFS_AO/REMI.zip`, pour les communes des départements 18, 28, 36, 37, 41, 45 ;
    - SNCF (TER et Intercités, toute la France) : `eu.ftp.opendatasoft.com/sncf/plandata/Export_OpenData_SNCF_GTFS_NewTripId.zip`.
    Les sources sont des **lignes de `transport_source`**, pas du code : une autre région s’ajoute par une ligne.
  - Lecture **sans dépendance** (`lib/gtfs.js` : ZIP par le répertoire central et `zlib`, CSV ligne à ligne). On ne garde que les arrêts à 12 km d’une mairie servie et 14 jours de départs : ~20 000 lignes pour la CC des Terres du Val de Loire. Calendrier (`calendar` + `calendar_dates`), passages après minuit, montée interdite et terminus écartés : **les vacances scolaires sont déjà dans les données**, aucun badge « période scolaire » n’est calculé.
  - **Arrêts : automatiques, puis affinés par la mairie** (choix du porteur). Automatique : arrêts de car à 2 km au plus de la mairie ; les **deux gares les mieux desservies** à 10 km au plus (nombre de départs, la plus proche à égalité). Pas les plus proches : pour Mézières, ce seraient deux haltes (Saint-Ay, environ 7 départs par jour, et Chaingy) au lieu de Meung-sur-Loire (environ 37). La mairie affiche ou masque n’importe quel arrêt à 10 km au plus, ou revient à l’automatique (`transport_choix`, RLS par commune, journal `transports.arret`).
  - **Écran calqué sur MAT** (« Prochains départs », planning sur 7 jours) avec les trains en plus ; bandeau « Bus » de l’accueil **à côté** de celui du carburant, comme MAT. Le transport à la demande n’a pas d’horaires : un lien vers la page de la Région.
  - **Rien d’inventé** : chaque écran dit d’où viennent les horaires et quand ils ont été lus ; ce sont des horaires **théoriques** (« retards et suppressions ne sont pas affichés »). Lecture en panne ⇒ derniers horaires gardés, alerte au super-admin au-delà de 2 jours (une par jour et par source). Horaires périmés (le fichier ne couvre plus aujourd’hui) ⇒ refusés comme une panne.
  - **Temps réel reporté** (choix du porteur) : des flux GTFS-RT existent, ils s’ajouteront sans changer le reste. → Fait : info trafic SNCF, décision 0063.
  - Tuile « Bus et trains » (plan du site, bureau) dans « Actualité et calendrier » : MAT n’a pas de tuile, on y entre par le bandeau. En « Associations et entreprises », elle ajoutait une rangée et déséquilibrait les colonnes du bureau.
- **Conséquences** :
  - La production doit joindre `fr.ftp.opendatasoft.com` et `eu.ftp.opendatasoft.com` (archives de 15 et 5 Mo, une lecture par jour et par source).
  - Les noms d’arrêts sont ceux de la source (« Mairie », « le Bréau ») : on ne les réécrit pas.
  - Écart relevé dans MAT (lecture seule, signalé au porteur) : ses horaires « vacances, vers Saint-Laurent-Nouan » à l’arrêt Mairie (18:06, 18:31, 19:05) sont ceux du Bréau ; la source donne 12:57 et 18:08.
