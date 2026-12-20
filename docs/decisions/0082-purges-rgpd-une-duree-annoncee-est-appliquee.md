# 0082 — Purges RGPD : une durée annoncée aux habitants est appliquée par la base

- **Statut** : accepté (20 décembre 2026) ; durées à confirmer par le DPO
- **Contexte** : la page « Données personnelles » annonçait des durées de conservation (signalements, idées, abonnements) qu’aucun code n’appliquait ; `docs/architecture.md` affirmait le contraire. Sessions, journal des admins et anomalies n’avaient aucune durée. Une durée annoncée sans purge est une information fausse donnée aux habitants.
- **Décision** :
  - `app.purger_rgpd()` (migration `0060`), lancée toutes les heures par `lib/purge-rgpd.js`, efface : signalements résolus ou rejetés depuis plus d’un an ; idées retenues ou non retenues depuis plus d’un an ; abonnements aux notifications en échec depuis plus de 30 jours ; sessions et liens de connexion expirés ; journal des admins et anomalies de plus d’un an. Les photos et captures sont effacées du stockage après la transaction (un objet non effacé est compté et journalisé ; sa ligne n’existant plus, il n’est servi à personne).
  - L’idée reçoit `statut_le`, posé par déclencheur à chaque changement de statut ; les idées déjà tranchées repartent du jour de la migration (rien d’effacé sur une date reconstituée).
  - Un signalement jamais clos et une idée « à l’étude » ne sont pas effacés : leur durée court à partir de la réponse.
  - RLS forcée : chaque table purgée reçoit une politique `purge_rgpd` réservée au propriétaire ; sans elle, la suppression « réussit » sur 0 ligne. Le test l’a vérifié par sabotage.
  - La leçon MAT ADR-0034 (« un abonnement en 404/410 se met à nul, il ne se supprime pas ») tient toujours au moment de l’échec : l’abonnement n’est effacé que 30 jours plus tard, et un réabonnement du même appareil le remet à zéro entre-temps.
- **Conséquences** : changer une durée demande une migration qui remplace la fonction **et** le texte de la page, dans la même PR. Les anomalies n’ayant pas de clôture, leur durée court depuis l’envoi. La mention « en cours de validation » reste affichée jusqu’à l’avis du DPO.
