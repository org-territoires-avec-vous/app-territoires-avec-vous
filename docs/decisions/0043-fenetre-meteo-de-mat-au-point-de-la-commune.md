# 0043 — Fenêtre météo de MAT au point de la commune, prévision en cache avec repli daté

- **Statut** : accepté
- **Contexte** : l’écran météo de TAV ne montrait qu’un résumé ; le porteur veut la fenêtre de MAT, « avec tout ». En recette, Open-Meteo répondait `HTTP 429` (plan gratuit partagé, une requête par ouverture d’écran) et la vigilance apparaissait « non configurée ».
- **Décision** :
  - `GET /api/meteo` rend la prévision au format de MAT (mêmes paramètres Open-Meteo, `past_days=1`, 10 jours), la vigilance du département au format de MAT (`vigilanceMat`, portage d’`extractDepartmentVigilance`), la qualité de l’air et les pollens (Open-Meteo Air Quality, comme `/env-local` de MAT) et le nom du département (API Géo).
  - `public/meteo-mat.js` est le portage du rendu de MAT (`mat-widgets.js`), sans nom de commune ni de département en dur : la zone vient de la réponse. Plancher de 16 px appliqué (règle 8), mesuré sur le rendu par `tests/e2e/meteo.test.js`.
  - Prévision en cache 30 min par commune ; sur une panne (429 compris), la dernière valeur réussie est servie jusqu’à 6 h, marquée `stale` et datée ; au-delà, 503 et « indisponible ». Lectures simultanées dédoublonnées.
  - Repli MET Norway (service public norvégien, CC BY 4.0, sans clé) quand Open-Meteo refuse : en recette, Render sort par une adresse IP partagée dont le quota gratuit est épuisé (429 permanent, le cache ne peut rien sans une première lecture réussie). La réponse est convertie au format d’Open-Meteo (`lib/met-norway.js`) ; rafales, risque de pluie et UV réel n’existent pas chez MET Norway et restent nuls ; lever et coucher du soleil calculés (NOAA). La source affichée suit (« MET Norway (CC BY 4.0) »). Une clé Open-Meteo payante (`OPEN_METEO_API_KEY`) reste possible.
  - Vigilance absente : « Vigilance Météo-France indisponible », jamais « pas de vigilance » (règle 10).
- **Conséquences** : la vigilance exige `METEOFRANCE_VIGILANCE_URL` et `METEOFRANCE_API_TOKEN` (les mêmes que MAT). Normales saisonnières (ERA5) et section Loire / nappe non reprises à ce stade : elles demandent des stations propres à chaque commune, donc une saisie par la commune.
