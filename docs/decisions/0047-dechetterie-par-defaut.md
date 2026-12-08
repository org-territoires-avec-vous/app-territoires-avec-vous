# 0047 — Déchetterie par défaut : la mairie propose, l’habitant choisit

- **Statut** : accepté (6 décembre 2026)
- **Contexte** : l’intercommunalité compte plusieurs déchetteries ; la plus proche de la mairie n’est pas toujours celle où vont les habitants (accès, horaires, inscription). Le porteur demande de pouvoir « choisir celle qu’on souhaite par défaut ». MAT, mono-commune, n’a pas ce besoin : c’est un écart décidé avec le porteur.
- **Décision** :
  - la mairie choisit sa déchetterie par défaut (console, onglet Mairie) : `commune_preference.dechetterie_defaut`, FK **composite** `(dechetterie_defaut, territoire_id)` vers `dechetterie`, donc jamais celle d’un autre territoire ; supprimée ⇒ `NULL` (« la plus proche ») ; la route vérifie aussi qu’elle est active et visible (RLS) ;
  - `GET api/dechetteries` renvoie `defaut` (null si la mairie n’a rien choisi ou si le site est inactif) ; l’ordre par distance ne change pas ;
  - l’habitant choisit « Ma déchetterie » dans l’écran Déchets (bouton « En faire ma déchetterie » depuis 0055), gardée sur le téléphone (`tav_dechetterie`, chaîne brute) ; elle passe en tête de l’écran et dans la carte Déchets de l’accueil. Priorité : choix de l’habitant, puis celui de la mairie, puis la plus proche.
- **Conséquences** : le choix de l’habitant ne quitte pas l’appareil (aucune donnée personnelle) ; un identifiant périmé (site supprimé) est ignoré.
