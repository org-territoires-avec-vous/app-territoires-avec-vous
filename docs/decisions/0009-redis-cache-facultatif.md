# 0009 — Redis n’est qu’un cache facultatif

- **Statut** : proposé
- **Contexte** : MAT stocke tout dans Redis (quota, octets, ADR-0017) ; une lecture ratée suivie d’une réécriture a déjà détruit l’historique.
- **Décision** : PostgreSQL est la seule source de vérité. Redis sert au cache (météo, référentiels, réponses MEL) et l’application fonctionne sans lui (cache mémoire). Statistiques : buffer mémoire, upsert agrégé toutes les 5 min.
- **Conséquences** : une panne Redis ne perd aucune donnée.
