# 0028 — Supervision : un mail par jour, une alerte une seule fois, les anomalies en base

- **Statut** : accepté
- **Contexte** : BF-50 (remontée d’anomalies), BF-51 (mail quotidien au super-admin), BF-52 (alertes immédiates). Leçons de MAT : un total qui absorbe l’événement qu’il devait montrer (ADR-0015 backend), « aucune » n’est pas « verte » (ADR-0045).
- **Décision** :
  - **Mail quotidien** (tâche horaire, à partir de 7 h, heure de Paris) aux super-admins actifs : erreurs serveur des dernières 24 h, disponibilité (contrôles internes réussis / effectués), état des tests du dépôt (dernière exécution sur `main`), coût Mistral du mois et budget, taille de la base et limite, puis une ligne par commune (questions MEL, signalements, signalements en attente depuis plus de 7 jours, abonnés push) et les anomalies ouvertes. Une valeur qu’on ne sait pas lire s’écrit « indisponible » ou « non configuré », jamais 0.
  - **Alertes immédiates** (contrôle toutes les 5 minutes) : au moins 10 erreurs serveur en 5 minutes, Mistral à 80 % du budget, base à 90 % de sa limite, base injoignable. Chaque alerte a une **clé** (`mistral-80:<mois>`, `base-90:<jour>`, `erreurs:<jour>T<heure>`) insérée dans `alerte_envoyee` par `app.alerte_a_envoyer` : à plusieurs instances, une seule l’envoie ; un envoi raté annule la clé. Le mail quotidien suit la même règle (`rapport:<jour>`).
  - Base injoignable : la table des alertes l’est aussi. L’alerte part en mémoire, au plus une fois par heure et par instance, vers `SUPERVISION_EMAIL` ou, à défaut, les derniers super-admins lus.
  - **Anomalies** : un formulaire dans chaque espace admin (type, page préremplie, description) les enregistre dans `anomalie` et les envoie par e-mail aux super-admins. Une panne d’e-mail ne perd pas l’anomalie. La capture d’écran (privée, usage `anomalie` du stockage) n’est proposée que depuis un espace communal : les clés d’objet sont rangées par commune (décision 0007).
- **Conséquences** :
  - Compteurs d’erreurs et de disponibilité **en mémoire, par instance** : à plusieurs instances, chacune ne voit que les siennes ; acceptable au pilote (une instance), à revoir avec la production.
  - L’état des tests demande `SUPERVISION_DEPOT` (et `GITHUB_TOKEN` pour un dépôt privé) ; sans eux, « non configuré ».
  - Taille de la base : `pg_database_size` ; la limite (`SUPERVISION_BASE_LIMITE_MO`) dépend de l’offre de l’hébergeur, à renseigner.
  - Mesures techniques ajoutées ensuite : décision 0092.
  - L’écran de lecture des anomalies dans la console reste à faire (la route `GET /api/admin/plateforme/anomalies` existe).
