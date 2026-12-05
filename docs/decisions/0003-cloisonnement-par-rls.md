# 0003 — Cloisonnement par row-level security, contexte par transaction

- **Statut** : proposé
- **Contexte** : une mairie ne doit techniquement pas lire les données d’une autre (BT-02). Un filtre applicatif oublié suffit à fuiter.
- **Décision** : RLS **forcée** sur toutes les tables métier. Le rôle `tav_app` n’a ni `BYPASSRLS` ni la propriété des tables. Chaque requête passe par `withContext()`, qui pose `app.territoire_id`, `app.commune_id`, `app.role` par `set_config(…, true)` (portée transaction, sans fuite entre requêtes d’un pool). Contexte absent ⇒ aucune ligne.
- **Conséquences** : pas de requête hors transaction ; les tests de cloisonnement sont écrits **avant** le schéma et bloquent le déploiement ; le super-admin passe aussi par une politique, jamais par un rôle qui contourne.
