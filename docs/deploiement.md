# Déploiement (T21, décision 0032)

Une seule image Docker pour tous les environnements ; tout se règle par variables d’environnement (`.env.example`, `docs/architecture.md` §4).

## Recette sur Render

Données **fictives uniquement** : la base refuse toute autre donnée (décision 0032).

1. Créer la branche `develop` à partir de `main` (Render déploie cette branche).
2. Render → **New → Blueprint** → ce dépôt : `render.yaml` crée le service `tav-recette` et la base `tav-recette-base` (Francfort, PostgreSQL 16).
3. Saisir les variables marquées `sync: false` :

   | Variable | Valeur |
   | --- | --- |
   | `PLATFORM_ADMIN_HOST` | l’hôte donné par Render, sans `https://` (ex. `tav-recette.onrender.com`) |
   | `SUPER_ADMIN_EMAIL` | votre adresse (reçoit le lien de connexion) |
   | `RECETTE_SIREN` | SIREN de l’EPCI à importer en fictif |
   | `RECETTE_COMMUNES` | slugs des communes à ouvrir, séparés par des virgules |
   | `RECETTE_ADMIN_TERRITOIRE` | adresse de l’admin du territoire (facultatif) |
   | `RECETTE_DECHETTERIES` | adresse du widget Publidata « Mes déchets » : déchetteries importées (ou mises à jour) à chaque démarrage (facultatif ; déjà renseignée dans `render.yaml`) |
   | `SMTP_URL`, `MAIL_FROM` | facultatif : sans eux, les e-mails sont écrits dans les journaux Render |
   | `S3_*`, `VAPID_*` | facultatif : fichiers et notifications « non configurés » sinon. La règle CORS du compartiment est posée au démarrage pour `PLATFORM_ADMIN_HOST` (+ `S3_CORS_ORIGINES` : autres domaines, séparés par des virgules) ; la clé S3 doit pouvoir la modifier |

4. Au premier démarrage, les journaux montrent : rôle `tav_app` créé, migrations, `environnement : recette`, amorçage. Ouvrir `https://<hôte>/connexion`, saisir `SUPER_ADMIN_EMAIL`, suivre le lien (boîte mail ou journal).
5. Les communes sont servies à `https://<hôte>/<slug>/`.

Si le rôle `tav_app` ne peut pas être créé (propriétaire sans `CREATEROLE`) : le créer une fois avec `psql "<adresse externe>" -v mdp_migrator=… -v mdp_app=<DATABASE_APP_PASSWORD> -f scripts/ci-roles.sql`, puis redémarrer.

Limites de l’offre gratuite : le service s’endort après inactivité (premier accès lent) ; la base gratuite expire après 30 jours (à recréer, ou passer à une offre payante).

## Rejouer le déploiement en local

```sh
MDP_LOCAL=… MDP_APP_LOCAL=… docker compose -f deploy/docker-compose.yml up --build
```

## Sauvegarde et restauration

```sh
pg_dump -Fc "$DATABASE_MIGRATOR_URL" > tav.dump
pg_restore --no-owner --role=tav_migrator -d "$DATABASE_MIGRATOR_URL" tav.dump
```

Restaurer une base de production en recette est refusé au démarrage (données non fictives).

## Production

Hébergeur : **Scaleway**, tout en un (décision 0053 : produits, dimensionnement, coût, variables). Sauvegardes : celles de la base managée. Domaines : non tranchés (`docs/risques-et-questions.md`). Même image, `APP_ENV=production`.
