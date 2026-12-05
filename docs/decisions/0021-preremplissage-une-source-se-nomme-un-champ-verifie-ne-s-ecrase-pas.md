# 0021 — Préremplissage : une source en panne se nomme, un champ vérifié ne s’écrase pas

- **Statut** : accepté
- **Contexte** : à l’activation, la fiche de la commune est préremplie depuis l’Annuaire de l’administration, le Répertoire national des élus et le Géoportail de l’Urbanisme (BF-30, BF-60). Ces référentiels se trompent ou tombent (risque R5). Une donnée fausse affichée comme sûre, ou une activation bloquée par un service tiers, seraient pires que l’absence.
- **Décision** :
  - Les sources sont interrogées **hors transaction**, en parallèle ; chacune réussit ou lève. Une erreur n’arrête rien : la source est nommée dans la réponse de l’activation et dans `commune_fiche.sources`, avec son état (`ok`, `vide`, `indisponible`, `non_configuree`).
  - Chaque champ écrit porte sa provenance (`commune_fiche.provenance` : source, date de lecture, état). Il reste `a_verifier` jusqu’à validation par la mairie ; vérifié (ou saisi à la main), il n’est **plus jamais écrasé** par un préremplissage. Un champ ni prérempli ni saisi s’affiche `indisponible`.
  - RNE : seuls nom, prénom et fonction sont gardés (minimisation). Pas d’adresse par défaut (`RNE_API_URL`) : une adresse devinée qui répondrait mal passerait pour une commune sans élus.
  - Zone PLU : demandée au point de la **mairie** ; sans coordonnées de mairie, pas de zone (jamais le centre de la commune).
  - Le journal d’intervention garde l’état des sources, jamais leurs données.
- **Conséquences** : les formats des API ne sont vérifiés que sur des fixtures (réseau coupé en dev et en CI) : le premier préremplissage réel se contrôle en recette (T21). Une source « non configurée » reste visible dans la console tant que la variable manque.
