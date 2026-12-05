# 0014 — Signalements en base, suivi par jeton

- **Statut** : proposé
- **Contexte** : Trello supprimé (BF-11) ; l’habitant n’a pas de compte.
- **Décision** : signalement en base, anonyme par défaut. Le navigateur reçoit un jeton de suivi (haché en base) et l’associe à son abonnement push ; sur réponse 404/410, l’abonnement est mis à nul, jamais supprimé (ADR-0003 et 0034 de MAT). Notification e-mail aux destinataires de la catégorie (BF-54).
- **Conséquences** : perdre le jeton, c’est perdre le suivi, pas le signalement.
