# 0032 — Recette : une seule image, préparée au démarrage, qui refuse en base toute donnée réelle

- **Statut** : accepté
- **Contexte** : T21 demande un second déploiement (recette) sans rien de propre à un hébergeur (règle 4), avec des données fictives uniquement (décision 0016). Une consigne « ne pas saisir de vraie commune » ne tient pas : l’import d’EPCI et le préremplissage savent créer de vraies communes en un clic.
- **Décision** :
  - **Une image** (`Dockerfile`), point d’entrée `scripts/demarrer.js` : avec `MIGRER_AU_DEMARRAGE=1`, `db/preparer.js` crée le rôle `tav_app` s’il manque (mot de passe `DATABASE_APP_PASSWORD`, adresse déduite de `DATABASE_MIGRATOR_URL`), applique les migrations, écrit l’environnement (`APP_ENV`) en base et le super-admin (`SUPER_ADMIN_EMAIL`). Rejouable : un redémarrage ne change rien.
  - **L’environnement est en base** (`plateforme_environnement`, migration 0015). En recette, un déclencheur refuse tout territoire ou commune non fictif, quel que soit le chemin d’écriture ; et la préparation refuse de démarrer si la base en contient déjà.
  - **Amorçage de recette** (`lib/recette.js`) : `RECETTE_SIREN` importe l’EPCI en fictif ; chaque commune reçoit l’adresse `hôte de la plateforme + /slug/` ; `RECETTE_COMMUNES` ouvre les communes listées (`en_arrivee`) ; `RECETTE_ADMIN_TERRITOIRE` crée l’admin du territoire. Un seul nom d’hôte suffit (celui de l’hébergeur). `RECETTE_DECHETTERIES` (adresse du widget Publidata « Mes déchets », renseignée dans `render.yaml`) importe les déchetteries du territoire à chaque démarrage, par le même code que la console (`enregistrerImport`) : horaires publics de sites publics, aucune donnée personnelle ; une source en panne est nommée au journal et ne bloque pas le démarrage. Ajouté le 8 décembre 2026, la recette n’ayant ni serveur de mails ni accès au journal depuis un téléphone pour se connecter à la console.
  - **E-mails** : en recette sans SMTP, le message (lien de connexion compris) est écrit au journal au lieu d’être perdu.
  - **Proxy** : `TRUST_PROXY` (syntaxe Express) pour lire protocole et IP derrière le proxy de l’hébergeur.
  - Fichier `render.yaml` pour la recette (Francfort, branche `main` tant qu’aucune production n’existe — puis `develop` —, déploiement après CI verte) ; `deploy/docker-compose.yml` pour rejouer le même déploiement en local. La procédure est dans `docs/deploiement.md`.
- **Conséquences** :
  - Les adresses e-mail des admins de recette sont réelles (il faut recevoir le lien) : seule exception admise aux « données fictives ».
  - Le propriétaire de la base doit avoir `CREATEROLE`, sinon `tav_app` se crée à la main (`scripts/ci-roles.sql`).
  - La production reste à choisir (hébergeur, domaines, sauvegardes) : T21 n’est fermé qu’avec elle. Sauvegarde et restauration de la recette : décision 0059. Le jour où elle existe, les PR ne se fusionnent plus que vers `develop` (CLAUDE.md).
