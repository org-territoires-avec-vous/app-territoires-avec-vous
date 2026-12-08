# 0055 — Écran Déchets comme MAT : « Ma déchetterie » et ses horaires, les autres se déplient

- **Statut** : accepté (demande du porteur, 8 décembre 2026) ; précise l’affichage habitant des décisions 0025 et 0047.
- **Contexte** : l’écran listait toutes les déchetteries dépliées l’une sous l’autre, avec un menu déroulant « Ma déchetterie », les seules plages du jour et la liste des déchets acceptés. Avec les 6 sites de la CCTVL, l’écran devenait long sans donner l’essentiel : les horaires de la semaine, été comme hiver. MAT montre une carte « Réseau des déchetteries » avec les horaires d’hiver et d’été.
- **Décision** :
  - **Titre de l’écran « Déchets »**, et l’ordre de MAT (`mat-dechets-notif.js`) : collecte, rappel, guide de tri **au-dessus** (à venir), déchetteries **en dessous**.
  - **Carte « Ma déchetterie »** : nom, état (ouverte / fermée / fermée exceptionnellement), plages du jour, puis les **horaires de la semaine par saison** — saison en cours d’abord (« · en cours »), période lue dans les bascules (« Été (avril → septembre) », ou « du 15 avril au 14 octobre » si la bascule n’est pas un 1er), jours aux plages identiques regroupés, jours fermés nommés. Un seul bloc « Toute l’année » si été et hiver sont identiques. Aucune plage : « Horaires non renseignés. », jamais un horaire supposé. Adresse et distance à la mairie en pied de carte.
  - **Autres déchetteries repliées** (`<details>`) : nom et état visibles ; le clic déplie le même détail et un bouton « En faire ma déchetterie » (choix gardé sur le téléphone, `tav_dechetterie`, décision 0047 ; le focus passe au nouveau titre). Le menu déroulant disparaît.
  - **Heures à la manière de MAT** (« 9 h – 12 h », « 18 h 30 ») ; espaces insécables et gluon (U+2060) après le tiret, qui autorise sinon la coupure (UAX 14) : une plage ne se coupe jamais en fin de ligne.
  - **Écart avec MAT** : pas de liste des déchets acceptés sur cet écran ; elle ira au guide de tri (`dechets_acceptes` reste en base et dans l’API).
- **Conséquences** :
  - La carte Déchets de l’accueil est inchangée (état et nom de « Ma déchetterie »).
  - Tests : `tests/e2e/dechets.test.js` (regroupement des jours, saisons, « Toute l’année », horaires absents, repli, changement de déchetterie, axe, 12 px, 24 px) ; `tests/e2e/essentiel.test.js` et `tests/e2e/meteo.test.js` adaptés.
