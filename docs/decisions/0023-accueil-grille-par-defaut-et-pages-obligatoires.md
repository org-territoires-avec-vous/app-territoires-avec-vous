# 0023 — Accueil : grille par défaut tirée du référentiel, pages obligatoires sans donnée inventée

- **Statut** : accepté ; disposition de la grille remplacée par 0033 (rubriques)
- **Contexte** : BF-26 (accueil 3 × 3 identique partout par défaut), BF-16 (la mairie réordonne, masque, ajoute des tuiles), BF-45 (plan du site, mentions légales, RGPD, déclaration d’accessibilité, obligatoires pour une collectivité). Aucun code propre à une commune, rien d’inventé.
- **Décision** :
  - La grille par défaut est celle du référentiel `module` (`par_defaut`, `ordre_defaut`) : une commune qui n’a rien personnalisé n’a **aucune** ligne `tuile`. Dès qu’elle enregistre une grille, la liste envoyée remplace la sienne en bloc (ordre = position).
  - Une grille entièrement masquée est refusée : la RLS cache les tuiles masquées à l’habitant, qui verrait alors la grille par défaut au lieu d’une grille vide.
  - Les quatre pages obligatoires sont servies à l’adresse de chaque commune et liées depuis un pied de page unique (mobile et bureau). Les coordonnées viennent de la fiche commune, l’hébergeur des variables `HEBERGEUR_NOM` / `HEBERGEUR_ADRESSE` ; une donnée absente s’affiche « indisponible ».
  - Déclaration d’accessibilité : « non conforme, aucun audit réalisé » tant qu’aucun audit n’existe (un taux ne s’annonce pas sans mesure). Durées de conservation RGPD affichées comme « en cours de validation » (`docs/expression-de-besoin.md`, §RGPD).
- **Conséquences** : un nouveau module se rend disponible en ajoutant une ligne au référentiel (avec `ancre`), sans code par commune. Texte ≥ 16 px, cibles ≥ 44 px et audit axe-core vérifiés sur le rendu, à 375 et 1280 px (`tests/e2e/accueil.test.js`). Les durées RGPD et l’hébergeur sont à confirmer avant la production.
