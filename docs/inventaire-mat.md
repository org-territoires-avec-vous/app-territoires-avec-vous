# Inventaire des fonctions de MAT — bascule de Mézières (T22)

Premier critère de T22 : **chaque fonction de MAT est reprise, ou abandonnée par décision écrite**, et l’inventaire est **signé par le porteur**. Ce document est la proposition à signer ; la colonne « Décision » est la sienne.

Relevé le 15 décembre 2026, en lecture seule : `mairie-mezieres/app-mezieres` (32 écrans `ov-*`, 31 modules `js/mat-*.js`, pages annexes) et `mairie-mezieres/chatbot-mairie-mezieres`. Côté TAV : `main` au commit `e7ecc6b` (T32 fusionné).

Légende de l’état dans TAV :
- **Repris** : l’écran ou la fonction existe et se règle par la commune ;
- **Partiel** : existe, avec un écart nommé ;
- **À venir** : écran en place qui dit honnêtement que le service n’est pas ouvert (décision 0034) ;
- **Absent** : rien dans TAV ;
- **Abandonné** : abandon déjà décidé (`docs/risques-et-questions.md`, `docs/architecture.md` §10).

Proposition : **Reprendre** (bloque la bascule), **Après** (reprise prévue, ne bloque pas), **Donnée** (repris comme contenu de Mézières en base, sans code propre), **Abandonner** (décision écrite ici), **À trancher** (le porteur choisit).

## 1. Écrans habitant

| # | Fonction de MAT | Dans MAT | État dans TAV | Proposition | Décision |
| --- | --- | --- | --- | --- | --- |
| 1 | Accueil : bandeau, tuiles, rubriques | `index.html`, `mat-core` | Repris (0033, 0034) | — | |
| 2 | Essentiel : mairie, météo, déchets, prochaine manifestation | `mat-widgets`, `mat-ambiance` | Repris (0031) | — | |
| 3 | Ciel météo et festif, fête du jour, jours fériés | `mat-ambiance`, `mat-jours-feries` | Repris (0035) | — | |
| 4 | Version bureau ≥ 1024 px, trois colonnes | `mat-desktop` | Repris (0074, remplace 0029) | — | Photo de fond choisie par la mairie ; randonnée, galerie photos et collectes non reprises (pas de données) |
| 5 | Actualités : photos, carrousel, vidéo et son | `ov-actu`, `mat-actus`, `mat-photos` | Repris (0022, 0041) | — | |
| 6 | Agenda | `ov-agenda`, `ov-event`, `mat-agenda` | Repris : iCal, OpenAgenda, saisie (0022, 0066) | — | |
| 7 | Événements locaux | `ov-events-locaux` | Repris (0072) : écran « Événements » (tuile facultative, rubrique des « Marchés »), agendas OpenAgenda choisis par l’intercommunalité, vrai rayon mesuré au lieu de l’événement | — | |
| 8 | MEL : questions, arbre, catégories | `ov-mel`, `mat-mel` | Repris (0027, 0060, 0065) | Contenus : voir §3 | |
| 9 | Signalement : photo, GPS, catégorie | `ov-signal`, `mat-forms` | Repris (0014, 0044, 0056) | — | |
| 10 | Suivi de mes signalements, réponse poussée | `ov-suivi`, `mat-pwa-notif` | Repris : suivi par jeton, push au changement de statut ou de réponse | — | |
| 11 | **Demande à la mairie** (formulaire de contact, réponse du secrétariat) | `ov-contact`, `/demande/repondre` | **Absent** : l’écran Mairie donne téléphone, e-mail, horaires | **À trancher** : reprendre (formulaire + réponse poussée), ou renvoyer vers l’e-mail | |
| 12 | **Signaler un bug de l’application** | `ov-bug` | **Absent** côté habitant (le bouton d’anomalie de T19 est réservé aux consoles) | **À trancher** | |
| 13 | Boîte à idées | `ov-idees` | Repris (0040, 0044) | — | |
| 14 | **Sondage citoyen** | `ov-sondages`, `mat-sondages` | **À venir** | **Reprendre** : la tuile existe dans MAT | |
| 15 | **Documents officiels** (à la une, temporaires, pastille « Nouveau ») | `ov-docs` | **À venir** | **Reprendre** | |
| 16 | **Documents du PLUi-H-D** | `ov-plui`, `mat-plui` | **Absent** (l’urbanisme ne montre que la zone et ses règles) | **Reprendre** : comme une rubrique des documents officiels | |
| 17 | Urbanisme : zone au point, règles du PLU | carte 3D, `data/plu-data.json` | Repris (0013, 0026) | Règles de Mézières : voir §3 | |
| 18 | Mon village en 3D, « Remonter le temps » | `ov-carte3d`, `mat-carte3d` | Repris (0049), avec ses écarts | — | |
| 19 | Météo : fenêtre, vigilance, air, pollens | `ov-meteo`, `mat-widgets` | Repris (0024, 0043) | — | |
| 20 | Écart à la normale du mois (ERA5) | `/meteo/normales` | **Partiel** : la normale est nommée, sans écart calculé | **Après** | |
| 21 | Eau : pluie, nappe, cours d’eau, restrictions, crues | `mat-eau8` | Repris (0069) | — | |
| 22 | **Alerte météo poussée** (niveau choisi par l’habitant) | `setMeteoNotifLevel`, polling backend | **Absent** : le push ne porte que les publications | **Reprendre** : des habitants y sont abonnés | |
| 23 | Déchets, déchetteries | `ov-dechets` | Repris (0025, 0038, 0047, 0055) | — | |
| 24 | **Rappel de collecte poussé** (la veille du bac) | `mat-dechets-notif`, `/cron/dechets` | **Absent** | **Reprendre** : des habitants y sont abonnés | |
| 25 | Réglage des notifications | `ov-notifs` | Repris par source (0037) | Ajouter les deux types ci-dessus | |
| 26 | Carburants | `ov-carburant` | Repris (0058) | — | |
| 27 | Bus Rémi ligne 8 | `ov-remi` | Repris : transports GTFS et temps réel (0062, 0063) | — | |
| 28 | Conseil municipal : trombinoscope | `ov-conseil`, `mat-trombi` | Repris (0070) | Élus et photos : voir §3 | |
| 29 | **Conseil municipal : onglets « Décisions » et « Projets », bandeau d’accueil** | `mat-conseil`, `data/conseil.json` | **Absent** | **Reprendre** : des séances et des décisions sont publiées | |
| 30 | Associations | `ov-assoc`, `mat-associations` | Repris (0068), **lu sur le site communal** | ⚠️ voir §4.3 | |
| 31 | Entreprises | `ov-entreprises` | Repris : Sirene (0068) | — | |
| 32 | Je viens d’emménager | `ov-guide`, `mat-guide-arrivee` | Repris, guide commun (`data/guide-arrivee.json`) | Fiches propres à Mézières (école, périscolaire, LAEP, fibre) : **Donnée** | |
| 33 | **Le saviez-vous ?** (fait du jour, réactions) | `mat-saviez-vous`, `data/saviez-vous.json` | **Absent** | **Reprendre** : condition de bascule (`docs/architecture.md` §10) | |
| 34 | **Vos photos** (envoi par les habitants, diaporama) | `ov-photos`, `ov-galerie-paysage` | **Absent** | **À trancher** | |
| 35 | Demander une subvention (association) | `ov-subvention` | **Absent** | **Donnée** : une entrée de FAQ de MEL, ou un document officiel | |
| 36 | Numéros d’urgence | `ov-nums` | Repris (0046) | — | |
| 37 | Personnalisation : thèmes, taille, daltonien, lecture vocale | `ov-accessibilite`, `mat-accessibility` | Repris (0035) | — | |
| 38 | Plan du site, mentions, RGPD, déclaration d’accessibilité | `ov-plansite`, `ov-rgpd` | Repris (0023) | — | |
| 39 | Nouveautés et version | `ov-changelog` | Repris : `data/nouveautes.json`, commun à la plateforme | L’historique de MAT n’est pas migré | |
| 40 | Installation : bandeau, étapes, compteur | `mat-pwa-notif`, `/api/install-count` | Repris (0048) | Compteur : voir §3 | |
| 41 | Badge « Territoria d’Or 2026 » | `index.html` | **Absent** | **À trancher** : donnée de la commune (distinction), ou abandon | |
| 42 | Le Majordome (présentation de MAT) | `ov-majordome` | **Absent** | **Abandonner** : présente MAT, pas la plateforme | |
| 43 | Le jeu du moment | `mat-jeu`, `jeux/` | Abandonné | Abandonner (déjà décidé) | |
| 44 | Randonnées : carte interactive des circuits | Lien externe vers le dépôt à part `mairie-mezieres/randonnees` (GitHub Pages, `rando.html`) : tuile, pied de page, bannière bureau ; MAT n’en embarque aucun code | Repris par une tuile « lien externe » (0041) | **Donnée** : tuile vers la même adresse, saisie par Mézières. Ni migration ni copie du dépôt, qui reste un site à part à garder en ligne après la bascule. Chiffres de la bannière bureau (12 circuits, 87 km, 3 niveaux) écrits en dur dans MAT : **non repris** | |

## 2. Administration et automatismes

| # | Fonction de MAT | Dans MAT | État dans TAV | Proposition | Décision |
| --- | --- | --- | --- | --- | --- |
| 44 | Connexion admin par mot de passe partagé | `/admin/login` | Remplacé : code à 6 chiffres par élu (0061) | Créer les comptes des élus de Mézières | |
| 45 | Trello pour les signalements et demandes | `/trello/webhook` | Remplacé : signalements en base (0014) | Voir §4.2 (cartes ouvertes) | |
| 46 | Tableau de bord, diagnostic des services, journaux | `admin.html` | Repris : supervision (0028) | — | |
| 47 | Mail de statistiques quotidien | `routes/admin-email.js` | Partiel : mail de supervision, fréquentation sans identifiant (0040) | — | |
| 48 | Programmation des actualités | `/admin/actus` | Repris (0022) | — | |
| 49 | Facebook : publication et webhook `#MAT` | `routes/webhook.js` | Abandonné | Abandonner (déjà décidé) | |
| 50 | Atelier fichiers | `mat-atelier-fichiers` | Abandonné | Abandonner (déjà décidé) | |
| 51 | Pipeline conseil-drive (Drive → PR) | `conseil-drive.yml` | Absent | **À trancher**, après le n° 29 : saisie en console, ou import | |
| 52 | Veille presse « Ils parlent de MAT » | `veille-presse.yml` | Absent | **Abandonner** : outil du porteur, pas de la commune ; peut rester dans le dépôt MAT | |
| 53 | Veille municipale (subventions, obligations) | `veille/` | Absent | **À trancher** : service aux élus de toutes les communes, ou abandon | |
| 54 | Veille technologique, suivi du dépôt, Dependabot | workflows | Sans objet : outillage du dépôt MAT | — | |
| 55 | Kit de réplication « Partager » | `partager.html` | Remplacé par la plateforme et le formulaire d’arrivée (0030) | Abandonner | |
| 56 | Film de présentation | `film/` | Sans objet : hors application | — | |
| 57 | Lecture du PDF Rémi par Claude Haiku, tableau de bord par l’API Anthropic | `lib/mel.js` | Non repris (souveraineté, `docs/audit-mat.md`) | Abandonner | |

## 3. Contenus à migrer (script de T22, exécuté une fois sur une copie)

| Contenu | Source dans MAT | Cible dans TAV | Remarque |
| --- | --- | --- | --- |
| Actualités, photos, vidéos | Redis `mat:actus`, Cloudinary | publications, S3 | Copier les fichiers ; ne rien laisser pointer vers Cloudinary |
| Agenda | Google Calendar (iCal) | Abonnement iCal de la commune | Réglage, pas de copie |
| Règles locales de MEL (école, crèche, LAEP, bruit, salle, cerfa…) | `DIRECT_RULES` de `lib/mel.js` | FAQ de Mézières, avec catégorie (0065) | Les règles nationales sont déjà en FAQ plateforme ; reprendre les tests de contenu en tests de données |
| Arbre de décision | `data/mel-tree.json` | FAQ et catégories de MEL | Trois copies dans MAT : partir de la clé Redis, la seule éditée par la mairie |
| Catégories de signalement | `mat-forms` | `signalement_categorie` | |
| Élus, photos, commissions | `ELUS` de `mat-trombi`, `img/trombi/` | Conseil municipal (0070) | **Accord de publication des photos exigé par la base** : à recueillir |
| Séances, décisions, projets | `data/conseil.json` | Après le n° 29 | |
| Associations | `mat-associations.js` | Annuaire (0068) | Voir §4.3 |
| Règles du PLU de Mézières | `data/plu-data.json` | `plu_regle` (super-admin) | |
| Corpus « Le saviez-vous ? » | `data/saviez-vous.json` | Après le n° 33 | Contenu relu, jamais écrit par une IA (MAT ADR-0012) |
| Idées, sondages, photos des habitants | Redis | À décider selon les n° 14 et 34 | |
| Compteur d’installations | `services.installation` | `commune_installation.nombre` | |
| **Abonnements push** | Redis `mat:subs`, `mat:notify:token:*` | `push_abonnement` | Voir §4.1 |
| Statistiques | Redis `mat:stats:*` | Non migrées | Polluées du 31 août au 17 septembre 2026 (MAT ADR-0048) |

## 4. Points bloquants pour la bascule

### 4.1 Garder les abonnés

Garder le même domaine et les mêmes clés VAPID ne suffit pas.
- **Les abonnements doivent être copiés** : le serveur ne peut envoyer qu’aux abonnements qu’il connaît. Ceux de MAT sont dans Redis (`mat:subs`, avec leurs préférences ; `mat:notify:token:*` pour les suivis de signalement).
- **Service worker** : MAT inscrit `./service-worker.js` à la portée `./`, TAV inscrit `sw.js`. Sur un téléphone déjà installé, l’ancien service worker continue de servir sa copie en cache tant que `/service-worker.js` ne répond pas par un script qui passe la main. Il faut donc servir un **service worker relais** à l’adresse de MAT, qui vide les caches `mat-v*` et laisse TAV s’inscrire, puis vérifier en recette que l’abonnement push survit au changement de script (même portée, même inscription).
- **Manifeste** : `id` et `start_url` à `./`. La commune doit être servie **à la racine** de `mezieres-lez-clery.fr` (et non sous un chemin, décision 0019) pour rester la même application installée.

### 4.2 Les demandes en cours

Les cartes Trello ouvertes portent un `MAT-REF` dont l’habitant attend la réponse. Deux options : migrer les cartes ouvertes en signalements avec leur jeton, ou laisser MAT répondre jusqu’à la fermeture de la dernière carte. **À trancher.**

### 4.3 Les associations n’ont plus de site à lire

TAV lit la liste des associations sur la page du site communal (0068). Or `mezieres-lez-clery.fr` **est** l’application : l’ancien site WordPress n’existe plus. Il faut soit une saisie initiale par migration (la liste de `mat-associations.js`), puis une correction par les associations, soit une autre page source. **À trancher.**

### 4.4 Production

La recette refuse toute donnée réelle (T21). La migration se répète donc sur une **copie en production** (Scaleway, décision 0053), qui n’existe pas encore. T21 reste un préalable.

## 5. Ce qui bloque la bascule, si la proposition est retenue

Reprendre avant de basculer : n° 14, 15, 16, 22, 24, 29 et 33 ; régler §4.1 à §4.3 ; finir T21.
À trancher par le porteur : n° 11, 12, 34, 41, 51, 53 et §4.2, §4.3.

## Signature

Inventaire validé par le porteur le : ____________
