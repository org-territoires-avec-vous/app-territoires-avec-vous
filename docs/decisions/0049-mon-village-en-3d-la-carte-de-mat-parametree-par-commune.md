# 0049 — « Mon village en 3D » : la carte de MAT, paramétrée par commune

- **Statut** : accepté (6 décembre 2026)
- **Contexte** : l’écran Urbanisme ne montrait qu’une ligne (« Zone : indisponible ») ; le porteur constate « toujours rien dans le PLU ». MAT a « Mon village en 3D » (`js/mat-carte3d.js`, ADR-0018, 0020, 0021, 0026, 0051 de MAT) : bâti en 3D (BD TOPO IGN, repli OpenStreetMap), zonage du Géoportail de l’Urbanisme, fiche des règles au clic, « Où suis-je », vue des communes du territoire, « Remonter le temps ».
- **Décision** : on **recopie** la carte de MAT (règle « On calque MAT ») — `public/carte3d.js` est le fichier de MAT, commentaires compris (ils racontent les pièges) ; MapLibre GL JS 5.24.0 auto-hébergé comme dans MAT (`public/vendor/maplibre/`, BSD-3) ; même gabarit HTML, mêmes CSS, mêmes couleurs (variables de MAT rattachées à `#urbanisme`, comme pour la météo). Seul ce qui est propre à Mézières est remplacé par des données lues en base :
  - centre = point de la mairie, `insee` = code de la commune, emprise = centre ± 0,047° / ± 0,03° (l’emprise de MAT autour de son bourg) — `GET api/carte3d` ;
  - les 25 noms écrits en dur dans MAT (`C3D_CCTVL`) = **les communes du territoire en base**, servies ou non (`app.communes_du_territoire_carte()`, fonction d’entrée : nom et point seulement) ; l’emprise du territoire est tirée de leurs points (+ 0,15°) ;
  - règles de la fiche = **`plu_regle`** saisies par le super-admin (`GET api/plu/regles`, dernière version approuvée par zone) ;
  - le chargement : à la **première ouverture de l’écran Urbanisme** (`carte3d()` dans `coquille.js`), pas au démarrage.
- **Écarts avec MAT** (à valider par le porteur) :
  - **couleurs de zone** : MAT les écrit pour ses codes (Ua, Ub, 1AU…) ; ici elles se calculent par **famille** normalisée du Géoportail (U, AU, A, N — couleurs de MAT) avec une nuance par code ;
  - **fiche** : MAT affiche son tableau propre (emprise, hauteur, recul, clôture, « abri / piscine / clôture : DP ou PC ? ») tiré de `data/plu-data.json` ; ici la liste `{titre, texte}` saisie, et « règles pas encore saisies » pour une zone sans saisie (rien d’inventé) ; libellé = celui du Géoportail (`libelong`) ;
  - **carte dans l’écran** (hauteur `min(75vh, 640px)`) et non dans un panneau plein écran ; le texte existant de l’écran (zone, document, contact) reste au-dessus ;
  - **avertissement du territoire** : la phrase de MAT sur le PLUi-H-D « en cours d’élaboration » (propre aux Terres du Val de Loire) est retirée ; le nom de la commune remplace « Mézières-lez-Cléry » ;
  - commune **sans point de mairie** : pas de carte, « Mon village en 3D indisponible » ;
  - le thème sombre de MAT n’existe pas dans TAV : ses règles `theme-sombre` ne sont pas reprises.
- **Conséquences** : le navigateur de l’habitant appelle `apicarto.ign.fr`, `data.geopf.fr` et `overpass-api.de`, comme dans MAT (aucune CSP dans TAV à ce jour ; à ouvrir si on en pose une). Les tests coupent le réseau externe : ils vérifient le montage, les paramètres, la fiche et l’accessibilité, pas le rendu des tuiles. En dev, seul `data.geopf.fr` passe le proxy (bâti visible, zonage « indisponible »). `scripts/check-sql.js` ignore désormais `vendor/` (code tiers, son `.query(` n’est pas du SQL).
