# 0092 — Mesures techniques dans la supervision : fichiers, tables, mémoire, sauvegarde, relevé quotidien

- **Statut** : accepté (demande du porteur, 26 décembre 2026) ; complète la décision 0028
- **Contexte** : la supervision donnait la taille de la base, mais rien sur les fichiers, la mémoire ou la dernière sauvegarde, et aucune tendance.
- **Décision** : cinq mesures dans l’onglet Supervision et dans le mail quotidien (`lib/mesures.js`).
  - **Fichiers** : somme de `media.taille_octets` (relue sur l’objet à l’envoi), au total et par commune. Pas d’inventaire du bucket : un objet orphelin n’est pas compté.
  - **Plus grosses tables** : `pg_total_relation_size`, index compris, les dix premières.
  - **Mémoire** : celle du processus Node, face à la limite du conteneur. Limite absente ou démesurée ⇒ « limite inconnue », sans pourcentage.
  - **Dernière sauvegarde vérifiée** : table `sauvegarde`, écrite par `scripts/noter-sauvegarde.js` à la **dernière** étape du passage de nuit. ⛔ Une copie qui n’a pas été restaurée, comptée et gardée ne se note pas.
  - **Relevé quotidien** : table `releve_technique`, une ligne par jour (Paris), aussi prise une minute après le démarrage (un hébergement qui s’endort n’atteint pas la première heure). Affiché sur 30 jours ; la tendance compare le plus ancien et le plus récent, et ne se calcule pas sur un seul relevé.
  - Base (migration `0071_mesures_techniques.sql`) : les deux tables sont celles de la plateforme, RLS forcée, contexte super-admin seul, ajout et lecture seulement.
- **Conséquences** :
  - Processeur et trafic restent à lire chez l’hébergeur. Aucune alerte nouvelle.
  - En production, les sauvegardes sont celles de la base managée (décision 0053) : la ligne dira « aucune enregistrée » tant que rien n’appelle le script.
  - Après une restauration, la dernière sauvegarde affichée est celle d’avant la copie restaurée : une copie ne contient pas sa propre note.
  - Une ligne par jour et par sauvegarde : pas de purge, aucune donnée personnelle.
