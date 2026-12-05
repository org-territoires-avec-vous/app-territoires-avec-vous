# 0024 — Météo, alertes, eau : chaque source a son état, aucune valeur par défaut

- **Statut** : accepté
- **Contexte** : BF-30, BF-32, BF-34. MAT a appris qu’une donnée absente affichée comme un 0 se lit comme une mesure (ADR-0022 de MAT), que VigiEau peut répondre « plusieurs zones » (409) et que la vigilance Météo-France demande un flux et une clé. Aucune commune ne doit être codée en dur.
- **Décision** :
  - Quatre sources, interrogées par le code INSEE, le département ou le point de la mairie (coordonnées de la commune, issues du champ `mairie` de geo.api.gouv.fr) : Open-Meteo, vigilance Météo-France (flux DPVigilance, même format que MAT), Géorisques (GASPAR), VigiEau. Les **crues** sont le phénomène 4 de la vigilance (données Vigicrues) : connues seulement si le flux les porte pour le département.
  - Chaque source rend un état : `ok` (avec la date de lecture), `indisponible` (panne, réponse mal formée, coordonnées inconnues) ou `non_configuree` (vigilance sans `METEOFRANCE_VIGILANCE_URL`). L’habitant lit « indisponible », jamais une valeur par défaut ; une mesure absente reste `null`.
  - VigiEau : 409 ou plusieurs zones ⇒ renvoi vers vigieau.gouv.fr pour vérifier chez soi (aucune adresse d’habitant demandée).
  - Cache en mémoire par commune et par source (30 min météo, 15 min vigilance, 1 h eau, 24 h risques ; un échec est gardé 5 min).
- **Conséquences** : en CI et en E2E, les sources sont simulées (fixtures au format réel) ; le serveur de test n’appelle aucune source réelle. Les formats d’Open-Meteo, de DPVigilance et de VigiEau sont ceux que MAT lit en production ; celui de Géorisques est à confirmer en recette (une réponse inattendue donne « indisponible », jamais une liste inventée). Le flux et la clé Météo-France sont à obtenir par le porteur.
