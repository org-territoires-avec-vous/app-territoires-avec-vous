# 0043 — Fenêtre météo de MAT au point de la commune, prévision en cache avec repli daté

- **Statut** : accepté
- **Contexte** : l’écran météo de TAV ne montrait qu’un résumé ; le porteur veut la fenêtre de MAT, « avec tout ». En recette, Open-Meteo répondait `HTTP 429` (plan gratuit partagé, une requête par ouverture d’écran) et la vigilance apparaissait « non configurée ».
- **Décision** :
  - `GET /api/meteo` rend la prévision au format de MAT (mêmes paramètres Open-Meteo, `past_days=1`, 10 jours), la vigilance du département au format de MAT (`vigilanceMat`, portage d’`extractDepartmentVigilance`), la qualité de l’air et les pollens (Open-Meteo Air Quality, comme `/env-local` de MAT) et le nom du département (API Géo).
  - `public/meteo-mat.js` est le portage du rendu de MAT (`mat-widgets.js`), sans nom de commune ni de département en dur : la zone vient de la réponse. Plancher de 16 px appliqué (règle 8), mesuré sur le rendu par `tests/e2e/meteo.test.js`.
  - Prévision en cache 30 min par commune ; sur une panne (429 compris), la dernière valeur réussie est servie jusqu’à 6 h, marquée `stale` et datée ; au-delà, 503 et « indisponible ». Lectures simultanées dédoublonnées.
  - Vigilance absente : « Vigilance Météo-France indisponible », jamais « pas de vigilance » (règle 10).
- **Conséquences** : la vigilance exige `METEOFRANCE_VIGILANCE_URL` et `METEOFRANCE_API_TOKEN` (les mêmes que MAT). Normales saisonnières (ERA5) et section Loire / nappe non reprises à ce stade : elles demandent des stations propres à chaque commune, donc une saisie par la commune.
