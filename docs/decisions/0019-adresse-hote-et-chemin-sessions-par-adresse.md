# 0019 — Une adresse = hôte + chemin ; routes, liens et sessions valent par adresse

- **Statut** : accepté (5 décembre 2026, T07)
- **Contexte** : sur une adresse partagée (`recette…/commune-a/`, `recette…/commune-b/`), l’hôte ne suffit pas à désigner la commune. Une API montée à la racine (`/api/admin`) ne saurait pas de quelle commune il s’agit, et un cookie posé sur l’hôte vaudrait pour toutes les communes de l’adresse.
- **Décision** :
  - toute requête (hors `/sante` et `/tls`) est rattachée à une **adresse** — hôte + chemin de la commune, ou l’hôte de la plateforme (`PLATFORM_ADMIN_HOST`) — par `lib/adresse.js`, qui **retire le chemin** de `req.url` : les routes s’écrivent relativement et valent sous chaque adresse ;
  - le lien de connexion et la session sont enregistrés pour l’adresse (`lien_connexion.hote`, `session.hote`) ; le cookie porte `Path=<chemin de la commune>` ;
  - le rôle d’un admin dépend de l’adresse : admin de **cette** commune, sinon de son territoire ; le super-admin seulement sur l’adresse de la plateforme ;
  - ouvrir le lien (GET) affiche un bouton ; seule sa validation (POST) consomme le lien — les antivirus de messagerie ouvrent les liens et les consommeraient.
- **Conséquences** : un admin de deux communes se connecte deux fois ; le super-admin n’a aucun droit sur l’adresse d’une commune (il passe par la console de la plateforme) ; tout lien interne se construit depuis `req.adresse.base`.
- **Révision (décision 0071)** : le super-admin entre désormais dans la console de chaque commune, en contrôle (rôle de la mairie, journalisé comme une intervention).
- **Complément (décision 0061)** : code à 6 chiffres en plus du lien (session dans le navigateur de l’élu), choix de la console sur l’adresse d’une commune (`?console=`), liste « Vos consoles ». Les sessions restent par adresse.
