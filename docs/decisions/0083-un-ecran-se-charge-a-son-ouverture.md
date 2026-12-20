# 0083 — Un écran se charge à son ouverture, pas au démarrage

- **Statut** : accepté (20 décembre 2026, « au démarrage ça met quelques secondes à tout afficher »).
- **Contexte** : au démarrage, `public/coquille.js` lançait **toutes** les fonctions de remplissage — 22, dont 16 pour des écrans fermés. Mesuré en recette (Meung-sur-Loire, Pixel 7) : ~25 lectures `api/*` partaient ensemble vers 1,3 s ; isolée, une lecture répond en ~250 ms, en rafale entre 400 ms et 1,9 s (un seul serveur, un seul pool). Les cartes de l’accueil attendaient donc derrière les entreprises, l’urbanisme, la carte des signalements (Leaflet 44 Ko + une tuile IGN) et la météo détaillée, que personne n’avait ouverts ; tout ne se stabilisait que vers 3 s. Les cartes du bureau étaient aussi lues sur téléphone, où elles sont masquées. Enfin, les 4 modules importés par `coquille.js` n’étaient découverts qu’après son téléchargement (une cascade de plus). MAT a fait le même choix (ADR-0041 « charger un écran quand on l’ouvre »).
- **Décision** :
  - au démarrage ne se lancent que l’accueil (`essentiel`), les actualités (elles posent la **pastille** de la tuile), l’installation, la fréquentation et les notifications (re-raccordement push, MAT ADR-0034) ;
  - chaque autre fonction se lance à la **première** ouverture de son écran (`tav:ecran`), ou tout de suite si l’écran est déjà ouvert (adresse `#agenda` à l’arrivée) ou si sa zone n’est dans aucun écran — la table `ECRANS_A_LA_DEMANDE` déclare la fonction et sa zone, l’écran se **déduit** (`closest('.ecran')`) ;
  - `bureau()` ne tourne qu’au-delà de 1024 px (une fois, y compris si la fenêtre s’élargit ensuite) ;
  - `<link rel="modulepreload">` pour `coquille.js` et ses imports dans `gabarits/coquille.html`.
- **Conséquences** :
  - le premier affichage d’un écran montre son « Chargement… » le temps d’une lecture (~250 ms) au lieu d’être déjà rempli ;
  - ⛔ une fonction qui alimente l’**accueil** (pastille, compteur, carte) ne va pas dans `ECRANS_A_LA_DEMANDE` : différée, elle se tairait sans erreur ;
  - ⚠️ un lien vers une ancre **intérieure** d’un écran différé (autre que `#publication-…`, déjà traité par `ecrans()`) n’ouvrirait rien : l’élément n’existe pas encore. Aucun n’existe aujourd’hui ; en ajouter un impose de l’ouvrir comme `#publication-…` ;
  - ⚠️ ajouter un `import` à `coquille.js` impose d’ajouter son `modulepreload`.
