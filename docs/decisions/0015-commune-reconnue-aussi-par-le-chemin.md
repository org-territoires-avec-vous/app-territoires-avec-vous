# 0015 — La commune est reconnue par le domaine ou par le chemin

- **Statut** : accepté (5 décembre 2026)
- **Contexte** : les domaines seront choisis en atelier ; d’ici là, les adresses sont provisoires et partagées (une seule adresse pour plusieurs communes).
- **Décision** : la table `domaine` associe un couple (hôte, préfixe de chemin) à une commune. `app.beaugency.fr/` et `recette…/rozieres-en-beauce/` passent par le même code. Le chemin devient la portée du manifest et du service worker : chaque commune reste installable séparément, avec ses propres abonnements.
- **Conséquences** : liens et ressources de l’application toujours relatifs à cette portée (contrôlé en E2E) ; passer d’une adresse provisoire à l’adresse définitive avant le lancement ne coûte rien, après le lancement fait perdre installations et abonnements (BT-10).
