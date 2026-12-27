# 0093 — Alertes météo sur le téléphone, au niveau choisi par l’habitant

- **Statut** : accepté (demande du porteur, 27 décembre 2026) ; complète les décisions 0022, 0024 et 0037.
- **Contexte** : MAT prévient de la vigilance Météo-France, à partir du niveau choisi (jaune, orange, rouge). TAV ne notifiait que les publications (inventaire, n° 22).
- **Décision** :
  - « Personnalisation » → Notifications : interrupteur « Alertes météo », puis « Niveau minimum » (jaune par défaut, comme MAT), visible seulement quand il est actif. Enregistré dans `push_abonnement.vigilance_min` (2 à 4 ; `NULL` = aucune alerte).
  - Toutes les 5 minutes, la vigilance de chaque département où quelqu’un est abonné est lue (même calcul que la fenêtre météo : en cours ou à venir dans les 36 h) et envoyée aux abonnés dont le niveau est atteint. Toucher la notification ouvre l’écran Météo.
  - Une alerte part **une fois** : sa signature (niveau, phénomène, fin — pas le début, que Météo-France avance) est réservée en base par département, donc sûre à plusieurs instances. Un changement réel (niveau, phénomène, fin) la renvoie.
  - Abonnés lus dans le contexte de chaque territoire, sous la RLS.
  - Sans flux Météo-France configuré, la page dit « pas encore disponibles » au lieu d’un interrupteur sans effet.
  - **Écart avec MAT** : jamais activées d’office. MAT les active avec les autres alertes ; ici « Activer les alertes » n’annonce que les actualités, le consentement ne vaut que pour elles.
  - **Pas de géolocalisation dans la météo** (confirme 0075) : la prévision est la même à quelques kilomètres et la vigilance vaut pour tout le département.
- **Conséquences** : une alerte dont l’envoi est interrompu par un arrêt du serveur n’est pas renvoyée. S’abonner pendant une alerte déjà envoyée ne la fait pas repartir. `METEOFRANCE_VIGILANCE_URL` et `METEOFRANCE_API_TOKEN` sont nécessaires.
