# 0006 — Connexion des admins par lien e-mail

- **Statut** : proposé
- **Contexte** : 50 admins communaux non techniques ; MAT utilise un mot de passe partagé, sans traçabilité individuelle.
- **Décision** : lien à usage unique, 15 min, jeton haché (SHA-256) en base, limitation de débit par e-mail et par IP. Session en cookie `HttpOnly`, `Secure`, `SameSite=Lax`, 30 jours glissants, révocable. Réponse identique que l’adresse existe ou non.
- **Conséquences** : dépendance à la délivrabilité des e-mails (SMTP UE, SPF/DKIM) ; un admin sans e-mail n’existe pas.
