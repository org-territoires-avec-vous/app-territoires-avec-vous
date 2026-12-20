# 0059 — Sauvegarde de la recette : copiée chaque nuit, restaurée aussitôt, comptée table par table

- **Statut** : accepté (13 décembre 2026, T21)
- **Contexte** :
  - T21 exige une sauvegarde quotidienne vérifiée et une restauration testée. La base gratuite de Render n’a ni sauvegarde ni restauration, et elle expire 30 jours après sa création.
  - La procédure écrite jusqu’ici (`pg_dump "$DATABASE_MIGRATOR_URL"`) **ne marchait pas** : la RLS est forcée, le propriétaire `tav_migrator` y est soumis, et `pg_dump` s’arrête à la première table (« query would be affected by row-level security policy »). Elle n’avait jamais été lancée ailleurs qu’en super-utilisateur local, qui ignore la RLS.
  - Le contournement évident, `pg_dump --enable-row-security`, est pire : sans contexte, il réussit en copiant **des tables vides**. Mesuré sur la base locale : `territoire`, `faq_entree` et `journal_admin` restaurées à zéro ligne, sans aucune erreur.
- **Décision** :
  - **`scripts/sauvegarder.js`** copie la base dans le contexte super-admin (`PGOPTIONS=-c app.role=super_admin`). Pour prouver que rien n’a manqué, il ouvre une transaction `REPEATABLE READ` et exporte son image de la base (`pg_export_snapshot`). `pg_dump --snapshot` copie cette image. Dans cette même image, le propriétaire lève `FORCE ROW LEVEL SECURITY` table par table, compte les lignes réelles, puis annule tout (`ROLLBACK`). Les comptes sont écrits à côté de la copie (`.lignes.json`).
  - **`scripts/comparer-restauration.js`** recompte la base restaurée de la même façon et exige l’égalité **exacte**, table par table. Un écart nomme la table.
  - **`scripts/verifier-restauration.sql`** vérifie la base restaurée :
    - toutes les migrations du dépôt sont appliquées ;
    - aucune table n’a la RLS activée sans être forcée, et des politiques existent ;
    - `tav_app` existe sans `BYPASSRLS`, ne possède aucune table et a gardé ses droits ;
    - au moins un territoire et une commune sont présents ;
    - en recette, rien que du fictif.
  - **Workflow `sauvegarde-recette.yml`**, chaque nuit à 2 h 47 UTC et à la demande :
    1. copie de la base Render (adresse externe, secret `RECETTE_DATABASE_URL`) ;
    2. chiffrement AES-256 (secret `SAUVEGARDE_PHRASE`) ;
    3. restauration **depuis la copie chiffrée** dans une base PostgreSQL 16 jetable ;
    4. comparaison des comptes, puis vérification SQL ;
    5. démarrage de l’application sur la base restaurée et page d’une commune servie en 200 ;
    6. copie chiffrée gardée 14 jours (artefact).

    Un secret absent fait échouer le passage : « pas de sauvegarde » n’est jamais vert.
  - La recette déploie **`main`** tant qu’aucune production n’existe (c’est ce que fait le service Render depuis le 7 décembre) : `render.yaml` est aligné.
- **Conséquences** :
  - **Restauration testée chaque nuit**, pas chaque trimestre : une copie qui ne se restaure pas se voit le lendemain.
  - Le `ALTER TABLE … NO FORCE` du comptage prend un verrou exclusif de quelques millisecondes par table, de nuit : acceptable en recette. **En production, la sauvegarde est celle de la base managée de Scaleway** (décision 0053) ; ce script n’y sert qu’à une copie ponctuelle (migration, changement d’hébergeur).
  - La copie part chez GitHub (hors UE). C’est admis parce que la recette ne contient que du fictif (la base refuse le reste) et que la copie est chiffrée. Elle contient pourtant les adresses e-mail réelles des admins de recette (décision 0032). **Jamais pour la production.**
  - Une migration fusionnée mais pas encore déployée sur Render fait échouer la vérification (« N appliquées dans la sauvegarde, N+1 dans le dépôt ») : c’est un déploiement en retard, à regarder.
  - L’expiration de la base gratuite à 30 jours n’est pas réglée par ce workflow. Il permet de la recréer avec ses données : nouvelle base, `pg_restore` de la dernière copie.
