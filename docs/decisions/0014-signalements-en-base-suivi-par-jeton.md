# 0014 — Signalements en base, suivi par jeton

- **Statut** : accepté (mis en œuvre par T14)
- **Contexte** : Trello supprimé (BF-11) ; l’habitant n’a pas de compte.
- **Décision** : signalement en base, anonyme par défaut. Le navigateur reçoit un jeton de suivi (haché en base) et l’associe à son abonnement push ; sur réponse 404/410, l’abonnement est mis en échec (`echec_le`), jamais supprimé (ADR-0003 et 0034 de MAT). Notification e-mail aux destinataires de la catégorie (BF-54).
- **Mise en œuvre (T14)** :
  - L’habitant écrit dans le contexte « public » de sa commune : la catégorie doit être active et de cette commune (RLS), la photo est un média **privé** vérifié après envoi. L’abonnement push est retrouvé par `app.abonnement_de_la_commune` : un endpoint d’une autre commune ne s’y rattache pas.
  - Le jeton (32 octets aléatoires) ne circule que dans le corps des requêtes, jamais dans une adresse ; `app.suivi_signalement` ne le reconnaît que sur l’adresse de la commune du signalement, et ne rend que statut, catégorie et réponses publiques.
  - Un événement de la mairie porte un statut, une réponse publique et/ou une **note interne**. Statut ou réponse ⇒ push ; la note interne n’entre ni dans la charge du push, ni dans le suivi (testé).
  - Une panne d’envoi d’e-mail ne fait pas perdre le signalement (journalisée). Limite de débit par adresse IP et commune (en base depuis la décision 0078 : partagée par toutes les instances).
- **Conséquences** : perdre le jeton, c’est perdre le suivi, pas le signalement. La purge à « 1 an après clôture » (`clos_le`) attend la validation des durées RGPD.
