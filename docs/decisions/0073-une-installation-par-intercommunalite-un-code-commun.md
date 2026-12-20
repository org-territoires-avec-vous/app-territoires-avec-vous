# 0073 — Une installation par intercommunalité, un code commun

- **Statut** : accepté (porteur, 17 décembre 2026)
- **Contexte** : la phase 3 prévoit d’ouvrir la plateforme à d’autres communautés de communes, sous condition de trancher « instance par territoire ou plateforme mutualisée » (`docs/expression-de-besoin.md`). Aucune intercommunalité ne portera seule le système pour les autres, et une base commune à plusieurs intercommunalités mélangerait contrats, responsabilités et pannes.
- **Décision** :
  - **On partage le logiciel, pas le serveur.** Chaque intercommunalité a sa propre installation : son conteneur, sa base PostgreSQL, son stockage de fichiers, ses e-mails, son contrat d’hébergement (≈ 30 € HT/mois, décision 0053) et son super-admin. Toutes tournent sur la même image Docker, construite depuis le même dépôt.
  - **Le volume n’est pas la raison.** Une seule base tiendrait sans peine dix intercommunalités. Les raisons sont :
    - **contrat et RGPD** : chaque intercommunalité signe avec son hébergeur ; chaque commune reste responsable de traitement, l’exploitant de l’installation sous-traitant (décision du 5 décembre 2026) ;
    - **panne et incident** : une migration ratée, une fuite ou une saturation ne touchent qu’un territoire ;
    - **sauvegarde** : la sauvegarde copie la base entière (décision 0059) ; dans une base commune, restaurer un territoire ramènerait les autres en arrière ;
    - **quotas** : Open-Meteo gratuit plafonne à 10 000 appels/jour (≈ 1 200 par intercommunalité, décision 0053), le budget de MEL (`MISTRAL_BUDGET_MENSUEL_EUR`) et l’hébergeur des mentions légales (`HEBERGEUR_NOM`) sont des variables d’environnement : une par installation, sans code à écrire.
  - **Aucun code par intercommunalité** (règle 3) : une nouvelle installation, c’est la même image, un `.env` et l’ouverture du territoire par SIREN dans la console du super-admin (décision 0050). Le modèle de données reste capable d’héberger plusieurs territoires dans une base (recette, territoires d’essai) : on ne retire rien.
  - **Pas de « kit » à la MAT.** Le code libre (MIT), l’image et `docs/deploiement.md` suffisent à qui veut s’installer seul, sans support promis.
- **Conséquences** :
  - **Les mises à jour se multiplient** : N installations à tenir à la même version. À construire quand une deuxième intercommunalité se présente, pas avant : une version numérotée (image étiquetée) publiée à chaque fusion sur `main`, appliquée par chaque installation à son rythme — les migrations passent déjà au démarrage (`MIGRER_AU_DEMARRAGE`, décision 0032) — et la CC des Terres du Val de Loire mise à jour la première. Une migration doit donc rester applicable depuis n’importe quelle version antérieure publiée.
  - **Pas de vue d’ensemble** : aucune statistique, FAQ de MEL ou annonce ne circule d’une intercommunalité à l’autre. Une FAQ ou un modèle utile à tous passe par le dépôt (`data/mel-modeles.json`, `data/marches-modeles.json`, `data/sorties-modeles.json`), comme aujourd’hui.
  - **Deux questions restent ouvertes** (`docs/risques-et-questions.md`, question 4) :
    1. **qui exploite chaque installation** : l’intercommunalité elle-même, si elle a une compétence technique, ou un même exploitant pour toutes (prestataire, opérateur public de services numériques, association), chaque installation restant séparée et payée par son intercommunalité ;
    2. **qui maintient le code commun** : aujourd’hui le porteur seul (R2). Piste : une association des intercommunalités utilisatrices, financée par une cotisation, qui paie la maintenance et arbitre les évolutions.
