# 0018 — Schéma en base : FK composites partout, fonctions d’entrée lues sous une politique du propriétaire

- **Statut** : accepté (5 décembre 2026, T03)
- **Contexte** : `docs/schema.sql` était une proposition. Sa mise en œuvre (`db/migrations/0002_schema.sql`) a montré quatre trous : des FK simples vers des données communales (photo, abonnement, événement de signalement) ; des lignes pouvant se dire de la commune A et du territoire T2, alors que la RLS lit les deux colonnes séparément ; des fonctions `SECURITY DEFINER` qui ne liraient rien, la RLS **forcée** s’appliquant aussi au propriétaire ; un journal et des anomalies qu’un admin de A pouvait écrire au nom de B.
- **Décision** :
  - toute FK vers une donnée communale inclut `commune_id` (vers une donnée du territoire : `territoire_id`) ; toute table qui porte `territoire_id` et `commune_id` référence `commune (id, territoire_id)`. Contrôlé sur le catalogue (`tests/db/cloisonnement/fk.js`), exceptions déclarées une à une avec leur raison (FAQ de la plateforme, capture d’anomalie, publication du territoire, logo du territoire) ;
  - `app.resoudre_domaine` et `app.suivi_signalement` lisent `domaine`, `commune`, `signalement`, `signalement_evenement` sous une politique `fonctions_entree` **réservée au rôle propriétaire** (`TO <propriétaire>`) ; `tav_app` n’en profite pas (testé) ;
  - `journal_admin` et `anomalie` : ajout par l’auteur **dans son périmètre** ;
  - `domaine` : plus d’unicité sur `commune_id` — une commune garde son adresse provisoire pendant la bascule vers son domaine propre (décision 0015) ;
  - droits : `tav_app` lit et écrit les tables, rien d’autre ; aucun accès direct à `lien_connexion` (ajout seul) ni à `session` ; journal en ajout seul ; `CREATE` retiré à `PUBLIC` sur `public`.
- **Conséquences** : une FK composite en `MATCH SIMPLE` n’est pas vérifiée si une de ses colonnes est nulle — d’où `commune_id NOT NULL` dès qu’une table est communale. Le propriétaire lit les quatre tables des fonctions d’entrée sans contexte : il ne sert qu’aux migrations. `docs/schema.sql` reste le document de conception ; la référence exécutable est `db/migrations/`.
