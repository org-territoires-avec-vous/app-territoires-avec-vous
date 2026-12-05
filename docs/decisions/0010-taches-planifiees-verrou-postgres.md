# 0010 — Tâches planifiées internes, verrou PostgreSQL

- **Statut** : proposé
- **Contexte** : mails quotidiens, rétention RGPD, synchronisation des référentiels. MAT dépend d’appels externes à `/cron/*`.
- **Décision** : planificateur dans le processus ; chaque tâche prend `pg_try_advisory_lock` ; exécution journalisée dans `tache_execution`. Rattrapage au démarrage si une exécution quotidienne manque.
- **Conséquences** : aucun service de planification externe ; plusieurs instances possibles sans doublon.
