# 0064 — Restauration de la recette : un bouton, une copie de sécurité d’abord, une seule transaction

- **Statut** : accepté (13 décembre 2026, T21)
- **Contexte** :
  - La décision 0059 sauvegarde la recette chaque nuit et prouve que la copie se restaure, mais **dans une base jetable**. Restaurer pour de vrai (la base gratuite de Render expire à 30 jours) restait une suite de commandes à taper à la main : déchiffrer, `pg_restore`, comparer, vérifier.
  - La procédure écrite exigeait une base **vide**. Or Render rattache la nouvelle base au service, qui la **migre et l’amorce aussitôt** (`MIGRER_AU_DEMARRAGE=1`, amorçage de la recette) : au moment de restaurer, elle n’est jamais vide, et `pg_restore` échoue sur la première table existante.
- **Décision** :
  - **`scripts/restaurer.js`** remplace le contenu d’une base existante par celui d’une copie, **en une transaction** : `DROP OWNED BY CURRENT_USER` (tout ce que possède le propriétaire), puis la copie rejouée (`pg_restore --no-owner -f`, puis `psql --single-transaction`). Une instruction en échec annule tout : la base reste telle qu’elle était, jamais à moitié restaurée. Mesuré : copie tronquée, objet d’un autre rôle qui bloque la suppression → base intacte.
  - Si le propriétaire possédait le schéma `public`, `DROP OWNED` le supprime : il est recréé avec l’accès par défaut de PostgreSQL (`USAGE` à tous). Sans lui, `tav_app` ne voyait plus aucune table — cas trouvé à l’essai, la copie ne portant pas cet accès.
  - Refus explicites : rôle `tav_app` absent (les droits de la copie ne pourraient pas être rendus ; démarrer le service une fois le crée), base cible en `production`.
  - **Workflow `restauration-recette.yml`**, à la demande seulement (Actions → « Restaurer la recette ») :
    1. saisie **`RESTAURER`** exigée : le contenu de la base est remplacé ;
    2. copie choisie : le numéro de passage indiqué, sinon la dernière sauvegarde réussie ; le passage est vérifié (bien une sauvegarde de la recette, réussie) et sa date écrite dans le résumé ;
    3. **copie de sécurité de la base actuelle avant d’y toucher**, chiffrée, gardée 14 jours (artefact `avant-restauration-…`) ;
    4. restauration, puis comptes identiques table par table et vérification SQL (décision 0059) ;
    5. redémarrage du service par le *deploy hook* de Render (secret facultatif `RENDER_DEPLOY_HOOK`), sinon un avertissement demande de le faire.
  - Même groupe de concurrence que la sauvegarde de nuit : les deux ne tournent jamais ensemble.
- **Conséquences** :
  - Recréer la base expirée tient en trois gestes : créer la base dans Render, coller son adresse externe dans `RECETTE_DATABASE_URL`, lancer le workflow.
  - **Pas de clé d’API Render** dans GitHub : elle donnerait la main sur tout le compte pour une opération mensuelle. Créer la base reste manuel ; le *deploy hook* ne sait que redéployer un service.
  - La vérification attend les migrations **de la copie**, pas celles du dépôt : une copie de la veille peut avoir une migration de retard, que le service applique à son redémarrage.
  - ⚠️ Si une sauvegarde de nuit a tourné **après** la recréation de la base, la « dernière copie réussie » est celle de la base neuve (amorçage seul). Indiquer alors le passage d’avant l’expiration. La copie de sécurité permet de revenir en arrière dans tous les cas.
  - Recette seulement. En production, la restauration est celle de la base managée (décision 0053).
  - La sauvegarde de nuit (décision 0059) restaure elle aussi par `scripts/restaurer.js` : la restauration réelle est donc exercée chaque nuit. Raison immédiate : le runner n’a que le client PostgreSQL 18, et `pg_restore -d` envoyait au serveur 16 un `SET transaction_timeout` qu’il refuse (premier passage réel, 13 décembre 2026).
  - Depuis GitHub, Render exige le chiffrement : `RECETTE_DATABASE_URL` se termine par `?sslmode=require` (sans lui : « SSL/TLS required »).
  - Les « DEFAULT ACL » de la copie sont **écartés** à la restauration : Render pose des privilèges par défaut pour son propre administrateur, que `tav_migrator` n’a pas le droit de recréer (« permission denied to change default privileges », deuxième passage réel). Aucune migration n’en pose. La CI en crée un pour un autre rôle, afin que ce cas reste vérifié par `tests/db/sauvegarde.test.js`.
