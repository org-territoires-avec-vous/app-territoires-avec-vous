# 0090 — Notifications de la mairie : chaque destinataire choisit son rythme

- **Statut** : accepté (demande du porteur, 25 décembre 2026) ; complète les décisions 0014, 0040 et 0044.
- **Contexte** : un signalement envoyait un e-mail à chaque fois, réglé tout en bas de l’onglet Signalements ; une idée ne prévenait personne. Dans une grosse commune, trop d’e-mails ne se lisent plus.
- **Décision** :
  - un onglet **Notifications** (Paramétrage) : la mairie et jusqu’à 20 destinataires, sans compte nécessaire. Pour chacun, ses catégories de signalement, ses thèmes d’idées et un rythme : **à chaque envoi**, **un résumé par jour**, **aucun e-mail** ;
  - par défaut, un signalement part à chaque envoi (il peut être urgent), une idée attend le résumé ;
  - **la mairie** (adresse de sa fiche) reçoit ce que personne d’autre ne reçoit, à son propre rythme. Un destinataire réglé sur « aucun » ne compte pas : la mairie prend le relais ;
  - le **résumé** part à partir de 7 h (Paris), avec ce qui est arrivé avant le jour même et n’a pas encore été résumé, seulement s’il y a du nouveau. Il dit aussi ce qui attend depuis plus de 7 jours (pas de relance à part). Ni contact d’habitant, ni photo ;
  - chaque e-mail porte un lien vers la fiche dans la console (`#onglet-idees/<id>`), qui s’ouvre dépliée.
- **Conséquences** :
  - les catégories d’un destinataire restent dans `signalement_categorie.destinataires` (source unique, déjà lue par l’arrivée d’une commune) ; rythmes et thèmes sont dans `notification_destinataire` (migration 0066). `PUT categories-signalement` sans `destinataires` les laisse tels quels ;
  - une seule instance envoie un résumé (dates avancées dans la transaction qui lit) ; si l’envoi échoue, elles reviennent en arrière et l’heure suivante réessaie ;
  - pas de notification sur téléphone pour les élus : l’e-mail atteint aussi un agent sans compte ;
  - l’étape d’arrivée « signalements » suit la même répartition : une catégorie sans destinataire est admise si la mairie la reçoit (adresse dans sa fiche, rythme autre que « aucun ») ;
  - tests : `tests/db/notifications.test.js`, `tests/e2e/notifications-mairie.test.js`.
