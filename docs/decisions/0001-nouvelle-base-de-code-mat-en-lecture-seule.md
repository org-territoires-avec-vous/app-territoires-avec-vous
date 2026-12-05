# 0001 — Nouvelle base de code ; MAT reste en lecture seule

- **Statut** : proposé
- **Contexte** : MAT est mono-commune (296 Ko de HTML en dur, 70 clés Redis sans commune, Trello, Google). Le transformer sur place casserait la production de Mézières.
- **Décision** : dépôt `app-territoires-avec-vous` neuf. On reprend de MAT des modules et des leçons (ADR), jamais par copie de fichiers entiers sans relecture. MAT n’est pas modifié jusqu’à la bascule.
- **Conséquences** : deux bases à maintenir jusqu’à la bascule ; les correctifs de MAT ne se reportent pas automatiquement.
