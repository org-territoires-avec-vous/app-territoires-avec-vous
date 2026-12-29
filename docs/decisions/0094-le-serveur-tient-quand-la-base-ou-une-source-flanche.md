# 0094 — Le serveur tient quand la base ou une source flanche

- **Statut** : accepté (demande du porteur, 29 décembre 2026) ; complète les décisions 0004, 0078 et 0081.
- **Contexte** : l’état des lieux du 29 décembre 2026 a mesuré quatre défauts, invisibles des tests. Redémarrer PostgreSQL arrêtait Node. Dix appels lents à l’API Géo faisaient passer les actualités de 26 ms à 5,7 s. En recette, changer `X-Forwarded-For` contournait les limites de débit. Le serveur ne compressait rien, seul le proxy de Render le faisait.
- **Décision** :
  - **Coupure de la base** : un écouteur « error » sur le pool (connexions au repos) **et** sur la connexion prise par `withContext`, que le pool n’écoute plus. La requête en cours échoue, la suivante prend une connexion neuve.
  - **Délais** (`DELAIS_POOL`) : 10 s pour obtenir une connexion, 60 s par requête et par transaction inactive.
  - **Arrêt propre** (`lib/arret.js`) : sur `SIGTERM`, les requêtes en cours finissent, puis la base est rendue ; 8 s au plus.
  - **Aucun appel externe dans une transaction** : `parEtapes` donne `base(fn)`, une transaction courte par appel. Concerne la commune du point, « Autour de moi », la météo, l’environnement, l’urbanisme, le code de l’annuaire et la notification d’un signalement. Pas non plus de `withContext` imbriqué : deux connexions par demande, donc un interblocage possible à dix demandes.
  - **`TRUST_PROXY` est un nombre**. `true` retient l’adresse que le client écrit lui-même : la production la refuse au démarrage. `GET /sante/proxy` donne la valeur (`sauts`) et l’adresse retenue (`ip`). Recette (Render) : **3**, mesuré le 29 décembre 2026 depuis deux réseaux.
  - **Compression** par le serveur (`compression` : Brotli ou gzip).
- **Conséquences** : si l’e-mail du code de l’annuaire échoue, la demande reste en base jusqu’à sa purge (1 jour) et compte dans la limite. Un nombre de proxys trop petit ferait partager une limite à tous les habitants : à revérifier sur `/sante/proxy` à chaque changement d’hébergeur ou de CDN.
