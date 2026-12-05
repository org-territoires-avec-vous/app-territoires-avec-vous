# 0005 — PWA sans framework, fichiers hachés au build

- **Statut** : proposé
- **Contexte** : MAT atteint Lighthouse 100 sans framework, mais le `?v=` manuel à trois endroits a causé des correctifs jamais arrivés (ADR-0019 de MAT).
- **Décision** : JavaScript sans framework, en modules ES, assemblé par esbuild avec noms hachés ; liste de précache générée. Coquille HTML rendue par le serveur avec la configuration de la commune.
- **Conséquences** : une étape de build ; la classe de bugs « fichier modifié sans nouveau `?v=` » disparaît ; la version affichée vient du build.
