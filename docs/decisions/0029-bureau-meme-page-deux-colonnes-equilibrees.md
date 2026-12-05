# 0029 — Version bureau : la même page, deux colonnes équilibrées par le navigateur

- **Statut** : accepté
- **Contexte** : BF-40, avancée au pilote pour Rozières-en-Beauce (T23). Leçon de MAT (ADR-0049) : au bureau, ce qui se voit d’une colonne sans fond, c’est la hauteur de son contenu ; une répartition écrite à la main (telle section à gauche, telle à droite) laissait 600 px de blanc sous deux colonnes.
- **Décision** :
  - Une seule page et un seul code (pas de second site) : au-delà de 1024 px, la feuille de style de la coquille change la mise en page. En haut, présentation et grille 3 × 3 côte à côte ; dessous, toutes les sections dans un conteneur en **colonnes CSS** (`columns: 2`, `break-inside: avoid`) : le navigateur répartit les sections pour équilibrer les hauteurs, quel que soit le contenu de la commune. L’ordre de lecture (clavier, lecteur d’écran) reste celui du document.
  - Écrans du pilote présents aux deux largeurs : accueil, actualités, agenda, « Ma mairie » (coordonnées et horaires de la fiche, « indisponible » sinon), signalement, pied de page. Les tuiles « Agenda » et « Ma mairie » ont désormais leur cible.
  - Contrôles E2E (`tests/e2e/bureau.test.js`) à 375 et 1280 px, sur deux communes fictives au contenu inégal : liste des écrans, repères, axe, texte ≥ 16 px, cibles ≥ 44 px, pas de défilement horizontal ; au bureau, écart de hauteur entre les deux colonnes ≤ 25 %, mesuré au bas de la dernière section de chaque colonne (jamais la hauteur d’un conteneur étiré).
- **Conséquences** : une section très longue (50 actualités) ne se coupe pas entre deux colonnes et peut déséquilibrer la page ; le plafond de 25 % le signalerait. La tuile « Je participe » n’a pas encore de cible (module à venir).
