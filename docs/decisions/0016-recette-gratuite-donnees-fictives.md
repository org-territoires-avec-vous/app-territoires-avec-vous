# 0016 — Recette gratuite sur Render, données fictives uniquement

- **Statut** : accepté (5 décembre 2026)
- **Contexte** : il faut faire tester avant de choisir l’hébergeur de production, sans payer ni refaire l’installation.
- **Décision** : recette sur l’offre gratuite de Render (région Francfort) avec une base PostgreSQL gratuite. Render étant américain, la recette ne contient **que des données fictives**. La production sera en France. Le passage d’un hébergeur à l’autre ne change que des variables d’environnement (image Docker unique, décision 0004).
- **Conséquences** : la recette s’endort et redémarre lentement ; les limites des offres gratuites (durée de vie de la base notamment) sont à revérifier au moment de la créer ; aucune donnée réelle d’habitant ou d’admin avant la production.
