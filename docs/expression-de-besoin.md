# Expression de besoin — plateforme « Territoire Avec Vous »

Nov 22, 2026 · @Fabrice

## Contexte et objectifs

La plateforme « Territoire Avec Vous », clin d’œil à « Mézières Avec Toi », fait de MAT un socle multi-communes : d’abord pour les 25 communes de la CC des Terres du Val de Loire (51 617 habitants), puis réplicable dans toute autre intercommunalité sans développement spécifique.

1. **Une seule base de code**, configurée par territoire et par commune.
2. **L’identité de chaque commune préservée** : « \[Commune\] Avec Toi », avec son nom, son logo et ses couleurs.
3. **Un coût d’exploitation sous 2 500 € par an** pour 25 communes.
4. **La réplication par configuration** : un nouveau territoire se déploie avec son code SIREN, sans toucher au code.

L’[étude des sites communaux](https://claude.ai/artifact/3GVQxX8oLebgBCB8FwWwSe) justifie le besoin : une seule commune propose un signalement en ligne, aucune ne permet de réserver une salle en ligne, 6 paient PanneauPocket et 4 n’ont pas de site.

## Périmètre

La plateforme est le portail citoyen du quotidien. Elle peut tenir lieu de site principal pour les communes qui le choisissent, petites ou grandes, au prix d’un rendu graphique plus sobre qu’un site sur mesure.

| Dans le périmètre | Hors périmètre |
| --- | --- |
| Actualités, agenda, notifications push | Imposer le remplacement des sites existants |
| Signalements gérés dans l’application | Outils externes de back-office (Trello, etc.) |
| Sondages, boîte à idées | Démarches administratives (renvoi vers service-public.fr, GNAU) |
| MEL, l’assistante IA | Paiement en ligne |
| Fiche commune, FAQ, documents | Réservation de salles en ligne (phase 3) |
| Informations intercommunales (déchets, transports, PLUi) | Gestion des inscriptions scolaires ou périscolaires |
| Tuiles vers les services externes existants |  |
| Version desktop, au choix de chaque commune |  |

## Acteurs et rôles

Quatre rôles, chacun limité à son périmètre ; l’habitant n’a pas besoin de compte.

| Rôle | Qui | Peut faire |
| --- | --- | --- |
| Habitant | Tout public, sans compte | Consulter, signaler, voter, poser une question à MEL, recevoir les notifications de sa commune |
| Admin communal | Au moins 2 élus ou agents par mairie, non techniques | Gérer le contenu, les signalements, l’identité, les tuiles et les statistiques de sa seule commune |
| Admin intercommunal | Au moins 2 agents de la comcom, non techniques | Publier les informations du territoire, activer les communes, inviter leurs admins, intervenir sur un espace communal (action journalisée) |
| Super-admin plateforme | Les développeurs (au moins 2) | IA, tests, santé des services, déploiements, création d’un nouveau territoire |

Les admins se connectent par lien envoyé par e-mail (« magic link »). La connexion GitHub actuelle n’est pas adaptée à des élus non techniques.

### Ressources nécessaires

Au moins deux personnes à chaque niveau, pour qu’une absence ne bloque jamais la plateforme.

| Niveau | Effectif minimum | Profil | Rôle |
| --- | --- | --- | --- |
| Développement et super-admin | 2 | Développeurs | Le concepteur développe la solution, puis la partage avec au moins un second développeur : revue de code, suppléance, maintenance |
| Administration intercommunale | 2 | Non technique | Informations du territoire, activation des communes, premier niveau de support |
| Administration communale | 2 par commune, soit 50 pour 25 communes | Non technique | Contenus, signalements et modération de la commune |

## Besoins fonctionnels

Chaque besoin porte un identifiant (BF-xx) pour le suivi ; la phase est précisée dans la priorisation.

### Console intercommunale

- **BF-01** Communes préchargées depuis le référentiel officiel, à partir du SIREN de l’EPCI : pas de création manuelle. La console active une commune et invite ses admins.
- **BF-02** Publication des informations intercommunales (déchets, transports, agenda du territoire, PLUi), visibles dans toutes les communes ou une sélection.
- **BF-03** Intervention sur un espace communal (lecture, modération, remplacement d’un admin absent), journalisée.
- **BF-04** Tableau de bord du territoire, avec les indicateurs de succès par commune : taux d’installation, signalements reçus et délai de traitement, questions posées à MEL. Le super-admin a les mêmes indicateurs pour tous les territoires.
- **BF-05** Catalogue des modules ouverts aux communes.

* **BF-07 Déchetteries** : la comcom gère depuis sa console chaque site (adresse, horaires d’été et d’hiver, déchets acceptés, fermetures exceptionnelles). La tuile Déchets affiche d’abord le site le plus proche de la mairie, avec la mention « ouverte » ou « fermée », puis les autres sites.

### Espace communal

On reprend les onglets du module admin actuel. Ceux de l’IA, des tests et de la santé des services passent au super-admin.

- **BF-10** Actualités, agenda, notifications push ciblées sur la commune. L’agenda est géré dans l’application, sans Google Calendar ; une commune peut importer en lecture un agenda existant par lien iCal pendant la transition.
- **BF-11** Signalements traités dans l’application, sans Trello : catégorie, photo, géolocalisation, statut, réponse à l’habitant.
- **BF-12** Sondages et boîte à idées.
- **BF-13** Fiche commune stockée en base et préremplie depuis les référentiels. Les données officielles (code INSEE, coordonnées, population) restent synchronisées et verrouillées ; les données pratiques (horaires, contacts, élus, services, salles) sont modifiables par la mairie. Avec la FAQ, elle alimente MEL et les autres modules.
- **BF-14** Documents (bulletins, comptes rendus) avec type, date et durée de validité, stockés dans l’application, sans Google Drive.
- **BF-15** Statistiques de la commune.
- **BF-16** Activation et ordre des modules.

### Identité de la commune

- **BF-20** Nom, logo ou blason, photo d’accueil et couleurs, choisies dans une palette qui garantit le contraste AA. Le logo sert par défaut, un personnage reste facultatif.
- **BF-21** Application installable propre à chaque commune : nom et icône.

### Tuiles externes

- **BF-25** Ajout de tuiles (nom, icône, adresse web, phrase pour MEL) et choix de leur ordre.

### Écran d’accueil

- **BF-26 Grille par défaut de 3 × 3 tuiles**, identique dans toutes les communes ; chaque mairie peut réordonner, masquer ou ajouter des tuiles.

|  |  |  |
| --- | --- | --- |
| Actualités (onglets « Ma commune » et « Terres du Val de Loire ») | Agenda | Signaler |
| MEL | Je participe (boîte à idées, sondages) | Ma mairie (horaires, élus, documents) |
| Météo, environnement et alertes | Déchets | Urbanisme |

- **BF-27 Tuiles en option**, regroupées dans « Plus de services » : carburants, transports en commun, randonnées, entreprises et associations, conseil municipal, nouveaux arrivants, et les tuiles externes.
- **BF-28 Urbanisme sans règlement intégré** : la tuile affiche la zone du Géoportail, le lien vers le document officiel et le contact de la mairie ; une commune sans PLU a un message adapté.

### Données automatiques et géolocalisées

- **BF-30** À l’activation, le code INSEE renseigne automatiquement les coordonnées, le code postal, la météo, la vigilance du département, le PLU (Géoportail de l’Urbanisme) et les horaires de la mairie (Annuaire de l’administration).
- **BF-31** Des fonctions calculées autour de la mairie principale : stations-service et prix des carburants, randonnées, et événements dans un rayon réglable par la commune (15 km par défaut depuis le 13 décembre 2026, 20 km auparavant), issus des agendas des communes de la plateforme, de la comcom et de DATAtourisme.

* **BF-32 Restrictions d’eau** (VigiEau), interrogées au point de la mairie principale. Aucune adresse d’habitant n’est demandée. Quand la commune compte plusieurs zones, une mention renvoie vers vigieau.gouv.fr pour vérifier chez soi.
* **BF-33 PLU** : la zone vient du Géoportail de l’Urbanisme. Le règlement PDF est intégré une fois et ses règles sont codées en dur par l’équipe de développement ; une modification du PLU est reportée par elle, hors de l’espace admin. Le PLUi remplacera ces données à son approbation.
* **BF-34 Alertes** : vigilance Météo-France, crues (Vigicrues) et risques naturels (Géorisques), par code INSEE ou par département.

### Navigation entre communes

- **BF-35** Un sélecteur « Autres communes du territoire » pour en consulter une autre sans réinstaller. La commune d’installation reste celle par défaut.

### Desktop

- **BF-40** Une version desktop de la même application (et non un second site), que toute commune peut choisir comme adresse principale pour ne plus maintenir deux sites. Limite assumée : un rendu graphique moins riche qu’un site sur mesure.

### Pied de page

- **BF-45** Plan du site, mentions légales et RGPD, déclaration d’accessibilité (obligatoire pour une collectivité).

### Publication, modération et gouvernance

Chaque commune publie et modère ses contenus, et en est responsable. La comcom publie dans son propre canal, jamais au nom d’une mairie.

- **BF-06 Canal « Territoire »** : la comcom ne publie jamais dans le fil d’une commune. Ses publications vont dans une rubrique « Terres du Val de Loire » distincte, à son nom et à son logo ; chaque mairie choisit d’afficher ou non ce bandeau sur sa page d’accueil, et peut relayer une publication dans son propre fil. Seules les alertes (crise, eau, sécurité), dont la liste est fixée dans la convention, s’affichent partout. L’habitant s’abonne séparément aux notifications « Ma commune » et « Mon territoire ».
- **BF-17 Modération** : chaque mairie modère les sondages, la boîte à idées et les signalements de sa commune.
- **BF-50 Remontée des anomalies** : un bouton dans chaque espace admin envoie bugs et demandes d’amélioration au super-admin, avec la commune, la page concernée et une capture.
- **Instance d’évolution** : un comité qui arbitre les demandes deux fois par an, avec le super-admin. Proposition : la commission communication de la comcom. À valider.

### Suivi, statistiques et veille

- **BF-51 Mail quotidien au super-admin** : santé technique (erreurs, disponibilité, tests), consommation et coût (Mistral, base, serveur) face au budget mensuel, usage par commune, signalements en attente depuis plus de 7 jours.
- **BF-52 Alertes immédiates au super-admin** : service en panne, budget Mistral à 80 %, base proche de sa limite.
- **BF-53 Veille technologique mensuelle** pour le super-admin, publiée en issue GitHub.
- **BF-54 Notification à la mairie** à chaque nouveau signalement.
- **BF-55 Mail de correction de MEL** aux admins communaux, quotidien et seulement s’il y a eu des questions (hebdomadaire en option) : d’abord les questions sans réponse, puis les réponses générées par l’IA « à vérifier », puis un résumé des réponses de l’arbre. Boutons « Valider » et « Corriger » : la correction crée ou modifie l’entrée de FAQ, utilisée par MEL dès le lendemain. L’admin peut supprimer une question contenant des données personnelles.
- Pas de mail de statistiques pour la comcom ni pour les communes : leurs statistiques sont dans leur espace admin.

### Arrivée d’une commune

- **BF-60 Préremplissage automatique** par code INSEE : mairie et horaires (Annuaire de l’administration), élus (Répertoire national des élus, à vérifier), zone PLU, eau, météo, alertes, et contenus du site WordPress s’il existe.
- **BF-61 Formulaire d’arrivée** dans l’espace admin, environ 1 heure : identité (logo, photo, couleur), choix de l’adresse, 2 admins, vérification du préremplissage, salles et services, documents, 10 questions fréquentes, catégories de signalement et destinataires, tuiles externes.
- **BF-62 Calendrier type** : J-30 réunion de lancement de 30 minutes ; J-15 formulaire complété et vérifié ; J-7 formation d’1 heure des admins et recette ; J0 lancement auprès des habitants (QR code, article pour le bulletin, affiche) ; J+30 bilan.
- **BF-63 Arrivée par vagues** de 4 à 5 communes après le pilote.

## Besoins de données et techniques

La nouvelle plateforme s’appuie sur une base PostgreSQL managée, hébergée en France ; Redis ne sert plus que de cache. Elle est construite en parallèle : MAT reste sur sa stack actuelle jusqu’à la bascule, décidée une fois la recette validée.

- **BT-01 Modèle à trois niveaux** : Plateforme, puis Territoire (EPCI, identifié par son SIREN), puis Commune (identifiée par son code INSEE). Chaque donnée porte son territoire et sa commune.
- **BT-02 Cloisonnement par la base** (row-level security) : une mairie ne peut techniquement pas lire les données d’une autre.
- **BT-03 Référentiels publics** : geo.api.gouv.fr (communes d’un EPCI, codes INSEE et postaux, coordonnées), Annuaire de l’administration, Géoportail de l’Urbanisme, prix des carburants, Open-Meteo, Météo-France.
- **BT-04 Configuration par commune** en base (modules, tuiles, thème) : aucun code propre à une commune.
- **BT-05 Fichiers** sur Scaleway Object Storage, rangés par commune, compressés dans le navigateur avant l’envoi.
- **BT-06 Deux environnements** : production et recette, avec une commune fictive.
- **BT-07 Import de contenus** depuis les sites WordPress existants (API REST), validé par l’admin communal.
- **BT-08 Sauvegardes** quotidiennes de la base, avec un test de restauration chaque trimestre.

* **BT-09 Tests automatisés** dans GitHub Actions, à chaque push sur `develop` : cloisonnement entre communes (un admin de A ne lit ni ne modifie rien de B, quelle que soit la route), API par rôle, parcours de bout en bout sur deux communes fictives, reprise de la suite de tests de MAT. Le déploiement en production est bloqué si un test échoue.
* **BT-10 Adresses** : chaque commune choisit à son arrivée entre une adresse de la plateforme, courte et commençant par son nom (par exemple beaugency.avecvous.fr, domaine à réserver), et son propre domaine ou un sous-domaine (par exemple app.beaugency.fr). Ce choix est définitif : changer d’adresse ensuite fait perdre les installations et les abonnements aux notifications. L’installation par les seniors passe surtout par un QR code (bulletin, affiche en mairie, flyer). MAT garde `mezieres-lez-clery.fr`.

La base managée ajoute un coût mensuel à l’estimation précédente ; son tarif reste à confirmer sur la grille Scaleway.

## Exigences non fonctionnelles

| Exigence | Cible |
| --- | --- |
| Accessibilité | RGAA / WCAG niveau AA, Lighthouse 100, tailles de MAT (texte ≥ 12 px, cibles ≥ 24 px — décision 0045), mode simplifié pour les seniors |
| Souveraineté | IA Mistral ; hébergement, base et fichiers en France ou dans l’UE |
| RGPD | Chaque commune est responsable de traitement, l’intercommunalité (exploitante) sous-traitante ; registre des traitements ; données personnelles des signalements réduites au minimum, avec une durée de conservation fixée |
| Performance | Moins de 3 s au premier affichage en 4G ; consultation hors ligne des dernières pages vues |
| Disponibilité | 99,5 % ; sauvegardes quotidiennes |
| Sécurité | Rôles cloisonnés ; journal des actions des admins ; connexion par lien envoyé par e-mail |
| Continuité | Code open source (MIT), documentation d’exploitation, prestataire de secours identifié |
| Coût | Moins de 100 € par commune et par an, hébergement et IA compris |

## RGPD

Le RGPD conditionne la mise en production : la plateforme traite peu de données personnelles, mais chacune doit être déclarée et avoir une durée de conservation.

| Donnée | Finalité | Conservation (à valider) |
| --- | --- | --- |
| Comptes admins (nom, e-mail) | Gestion des accès | Durée du mandat ou de la fonction |
| Signalements (texte, photo, lieu ; contact facultatif) | Traitement par la mairie | 1 an après clôture |
| Abonnements aux notifications (identifiant de l’appareil, commune) | Envoi des notifications | Jusqu’au désabonnement |
| Questions posées à MEL | Réponse et amélioration des réponses | 30 jours |
| Sondages, boîte à idées | Consultation des habitants | 1 an après clôture |
| Statistiques | Pilotage | Agrégées, sans traceur |

1. **Répartition des rôles** : chaque commune est responsable des traitements de ses données, l’exploitant de la plateforme est sous-traitant. À valider avec le DPO.
2. **Signalements anonymes par défaut**, contact facultatif, avec la consigne de ne pas photographier de personnes.
3. **Avertissement sous MEL** : ne pas saisir de données personnelles. Le lieu de traitement chez Mistral est à confirmer dans son contrat.
4. **Hébergeurs sous contrat de sous-traitance conforme.** Render, Upstash et Cloudinary sont américains : la migration vers Scaleway lève aussi ce point.
5. **Mentions d’information** dans l’app, une ligne au registre de chaque commune, une mesure d’audience sans cookie pour éviter le bandeau.

## Points challengés et décisions à prendre

Sept propositions sont ajustées ; le mode de déploiement attend l’accord de la comcom.

| Sujet | Proposition initiale | Avis | Décision |
| --- | --- | --- | --- |
| Création des communes | Création depuis la console comcom | Inutile : les communes sont connues. On les importe depuis le référentiel EPCI, et la console se contente d’activer et d’inviter. Création manuelle seulement en cas de fusion | À valider |
| Outils externes | Tous supprimés | Oui pour le back-office (Trello). On garde les tuiles vers les services des communes (portail famille, cinéma) | À valider |
| Personnage | Personnalisable par commune | Le logo par défaut ; un personnage demande un graphiste. MEL garde un avatar commun, à côté du logo de la commune | À valider |
| Couleurs | Libres | Une palette contrôlée, sinon le contraste AA n’est plus garanti | À valider |
| Desktop | Pour les petites communes | Oui, mais la même application en responsive, pas un outil de création de site | À valider |
| Bascule entre communes | Souhaitée | Utile mais pas indispensable : phase 2. La commune d’installation reste celle par défaut, pour ne pas perdre les seniors | À valider |
| Pied de page | Plan du site et RGPD | On ajoute la déclaration d’accessibilité et les mentions légales, obligatoires pour une collectivité | À valider |
| Déploiement | Non précisé | La comcom sera le payeur ; on déploie un seul territoire. Pour d’autres comcoms : **une installation chacune** (sa base, son serveur, son contrat), sur le même code — décision 0073 | Tranché (17 décembre 2026) |

## Priorisation

Le pilote couvre 2 ou 3 communes, dont Mézières, avec le strict nécessaire. Le reste vient une fois l’usage validé.

| Phase | Contenu | Condition de passage |
| --- | --- | --- |
| 1. Pilote | BT-01 à BT-06, BT-08, BF-01 à BF-03, BF-10, BF-11, BF-13, BF-16, BF-20, BF-21, BF-07, BF-26, BF-28, BF-30, BF-32, BF-33, BF-34, BF-45, BF-51, BF-52, BF-54, BF-55, BF-60 à BF-62, BF-06, BF-17, BF-50, BT-09, BT-10 | Accord de principe de la comcom, prérequis RGPD levés |
| 2. Déploiement aux 25 communes | BF-04, BF-05, BF-12, BF-14, BF-15, BF-25, BF-27, BF-31, BF-53, BF-63, BF-35, BF-40, BT-07 | Pilote stable 3 mois, retours des mairies pilotes |
| 3. Réplication et extensions | Une installation par comcom, sur le code commun (décision 0073) ; réservation de salles si 3 communes au moins la demandent | Exploitant de chaque installation et maintenance du code commun désignés (question ouverte 4) |
