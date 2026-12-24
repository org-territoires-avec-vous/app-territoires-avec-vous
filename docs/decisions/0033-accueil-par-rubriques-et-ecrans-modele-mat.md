# 0033 — Accueil sur le modèle de MAT : rubriques thématiques, un écran par tuile, fête du jour

- **Statut** : accepté (demande du porteur, 6 décembre 2026, sur la recette) ; tuiles, bandeau et bureau précisés par la décision 0034 ; ordre des rubriques et rubrique des liens externes par la décision 0087
- **Contexte** : en recette, l’accueil ne ressemblait pas à MAT : grille 3 × 3 suivie de toutes les sections empilées, d’où des doublons (météo, déchets, agenda, mairie présents dans l’essentiel, la grille et les sections), fond blanc, pas de fête du jour. Le porteur veut retrouver la cible : regroupement par thème, aucune redondance.
- **Décision** :
  - **Bandeau de la commune** (couleur principale de la palette ; sans palette, le vert de MAT `#1f4d36`, texte blanc) : nom de l’application, date et **fête du jour**, puis les cartes de l’essentiel (décision 0031), Urgences et Personnalisation.
  - **Rubriques** : chaque module du référentiel porte une rubrique et un sous-titre court (migration 0016) — Démarches et services (MEL, Ma mairie, Urbanisme), Actualité et calendrier (Actualités, Agenda), Participez et signalez (Signaler, Je participe), Vie pratique (Météo et alertes, Déchets). Ordre des rubriques fixe (`RUBRIQUES`, `lib/pages.js`) ; dans une rubrique, l’ordre de la grille de la commune ; une tuile externe va dans « Liens utiles » ; une rubrique vide n’est pas affichée. Rien de propre à une commune.
  - **Écrans** : les sections ne s’affichent plus sous la grille. L’adresse `#ancre` ouvre la rubrique seule et efface l’accueil ; « Retour à l’accueil » le rend, le focus revient à la tuile d’origine ; une ancre intérieure (`#publication-…` d’une notification) ouvre l’écran qui la contient. Cartes de l’essentiel et tuiles ouvrent le même écran : aucun contenu en double. Sans JavaScript, tout reste affiché.
  - **Habillage de MAT** : police Nunito (variable, auto-hébergée, `public/polices/`), fond crème, tuiles blanches arrondies avec pastille d’icône teintée de la couleur de la commune, intitulés de rubrique en capitales.
  - **Fête du jour** : calendrier national des prénoms repris de MAT (`public/fete-du-jour.js`), abréviations écrites en toutes lettres, calculé à l’heure de Paris.
  - Bureau (≥ 1024 px) : cartes de l’essentiel sur une ligne, rubriques en grille de deux colonnes (rangées alignées, donc équilibrées), trois tuiles par rangée ; l’écart ≤ 25 % de la décision 0029 se mesure entre les deux colonnes de rubriques.
- **Conséquences** :
  - Remplace la grille 3 × 3 de BF-26 / décision 0023 (les 9 tuiles par défaut restent, rangées autrement) et la disposition « présentation et grille côte à côte, sections en deux colonnes » de la décision 0029.
  - « Je participe » ouvre un écran qui dit que la boîte à idées et les sondages ne sont pas encore ouverts (module à venir).
  - Les tests E2E ouvrent un écran par son adresse avant d’y agir ; axe, texte ≥ 16 px et cibles ≥ 44 px sont mesurés sur l’accueil et sur chaque écran.
  - Reste de MAT non repris (données propres à la commune, à modéliser avant d’être affichées) : bus, carburant, « Le saviez-vous ? », conseil municipal, jours de collecte des bacs.
