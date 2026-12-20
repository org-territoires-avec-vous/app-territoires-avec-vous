# 0084 — Fichiers versionnés par leur contenu, calculé au démarrage

- **Statut** : accepté (20 décembre 2026, « c’est plus rapide sur MAT ») ; réalise sans étape de build la partie « fichiers hachés » de la décision 0005.
- **Contexte** : après la décision 0083, l’accueil restait plus lent que celui de MAT. Mesuré en recette à la **seconde** ouverture : 7 fichiers sur 11 (`coquille.js`, ses imports, les polices) repartaient vers le serveur, sans `Cache-Control`, donc revalidés à chaque visite. Sur l’offre gratuite de Render (0,1 CPU), ces requêtes passent l’une après l’autre et retardent les lectures de l’accueil. MAT sert les siens depuis le téléphone (`?v=` + service worker), mais son `?v=` est **manuel**, et l’oubli d’un `?v=` a déjà empêché un correctif d’arriver (MAT ADR-0019).
- **Décision** :
  - au démarrage, `routes/commune.js` calcule l’empreinte (SHA-256, 12 caractères) de chaque fichier de `STATIQUES`, **sauf `sw.js`** ;
  - les références sont réécrites : `{{base}}<fichier>` dans les gabarits (coquille, pages d’information), et dans les scripts `'<fichier>'`, `'./<fichier>'`, `` `${…}<fichier>` `` (imports, `import()`, Leaflet, MapLibre, météo) ;
  - l’empreinte porte sur le corps **réécrit** (point fixe) : modifier `essentiel.js` change aussi l’empreinte de `coquille.js` et de `carburants.js`, qui le citent ;
  - `<fichier>?v=<bonne empreinte>` est servi `public, max-age=31536000, immutable` ; sans empreinte ou avec une empreinte périmée (accueil gardé par le service worker, décision 0079), le contenu actuel en `no-cache`.
- **Conséquences** :
  - une seconde ouverture ne redemande aucun de ces fichiers (vérifié dans Chromium : 8 à la première ouverture, 0 à la seconde) ;
  - aucun numéro à incrémenter : un fichier modifié change d’adresse au déploiement suivant ;
  - ⛔ un nouveau fichier servi doit entrer dans `STATIQUES` et être cité sous l’une des formes ci-dessus, sinon il n’est pas versionné (il reste servi, en `no-cache`). `tests/e2e/demarrage.test.js` refuse un `.js`, `.css` ou `.woff2` demandé sans empreinte ;
  - ⚠️ `sw.js` garde une adresse fixe : un service worker ne se renomme pas ;
  - ⚠️ Playwright désactive le cache HTTP dès qu’une route est interceptée (`couperReseauExterne`, obligatoire) : le test vérifie les adresses et les en-têtes, pas l’absence de requête.
