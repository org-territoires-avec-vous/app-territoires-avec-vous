# 0044 — Signalements et idées à l’identique de MAT, ouverts dès la création de la commune

- **Statut** : accepté
- **Contexte** : en recette, « Signaler » affichait « pas encore ouverts » (aucune catégorie saisie) et les deux écrans ne ressemblaient pas à MAT (liste déroulante, description obligatoire, thèmes différents). Le porteur demande l’identique de MAT.
- **Décision** :
  - à la création d’une commune, un déclencheur (`app.categories_signalement_mat`, propriétaire seul) pose les six catégories de MAT avec leur pictogramme : Voirie, Éclairage, Propreté, Signalisation, Espaces verts, Bâtiment ; les communes existantes sans catégorie les reçoivent par la migration 0021. La mairie les modifie dans la console ;
  - sans destinataire saisi pour la catégorie, l’e-mail part à l’adresse de la fiche mairie ;
  - écran habitant de MAT : catégorie par boutons (`aria-pressed`, groupe nommé), description facultative, « Prendre une photo » / « Choisir dans la galerie » avec aperçu et retrait, bouton « Utiliser ma position GPS », écran « Signalement envoyé ! » ;
  - idées : thèmes de MAT (Voirie, Environnement, Animations, Services, Enfance, L’application, Autre) en boutons, tri « Populaires », « Récentes », « Mes idées » (identifiants gardés sur l’appareil). Les anciennes valeurs sont converties par la migration.
- **Conséquences** : une commune a toujours des catégories ; un test vérifie le jeu par défaut à la création. Les tailles (polices, boutons) suivent le chantier « tailles de MAT ».
