# 0012 — La comcom publie dans son propre canal

- **Statut** : accepté (5 décembre 2026)
- **Contexte** : BF-06, chaque mairie est responsable de son fil.
- **Décision** : `publication.canal` vaut `commune` ou `territoire`. Une publication du territoire a `commune_id` nul et une liste de communes ciblées ; un relais crée un lien `publication_relai`, jamais une copie. La comcom ne publie **que** dans sa rubrique : aucune alerte ne s’impose au fil d’une commune (décision du 5 décembre 2026, à revoir si un besoin apparaît).
- **Conséquences** : la RLS interdit à un admin du territoire d’écrire dans `canal = 'commune'` ; son intervention (BF-03) passe par une route dédiée et journalisée.
