# 0012 — La comcom publie dans son propre canal

- **Statut** : proposé
- **Contexte** : BF-06, chaque mairie est responsable de son fil.
- **Décision** : `publication.canal` vaut `commune` ou `territoire`. Une publication du territoire a `commune_id` nul et une liste de communes ciblées ; un relais crée un lien `publication_relai`, jamais une copie. Seules les alertes de la liste conventionnelle s’affichent partout.
- **Conséquences** : la RLS interdit à un admin du territoire d’écrire dans `canal = 'commune'` ; son intervention (BF-03) passe par une route dédiée et journalisée.
