# Déploiement (T21, décision 0032)

Une seule image Docker pour tous les environnements ; tout se règle par variables d’environnement (`.env.example`, `docs/architecture.md` §4).

## Recette sur Render

Données **fictives uniquement** : la base refuse toute autre donnée (décision 0032).

1. Render déploie `main` tant qu’aucune production n’existe (ensuite : `develop`, décision 0059).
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
   | `OPENAGENDA_API_KEY` | facultatif : clé publique de lecture d’OpenAgenda (compte OpenAgenda → paramètres → API). Sans elle, une commune qui déclare un agenda OpenAgenda voit « clé non configurée » et rien n’est importé (décision 0066) |

4. Au premier démarrage, les journaux montrent : rôle `tav_app` créé, migrations, `environnement : recette`, amorçage. Ouvrir `https://<hôte>/connexion`, saisir `SUPER_ADMIN_EMAIL`, suivre le lien (boîte mail ou journal).
5. Les communes sont servies à `https://<hôte>/<slug>/`.

Si le rôle `tav_app` ne peut pas être créé (propriétaire sans `CREATEROLE`) : le créer une fois avec `psql "<adresse externe>" -v mdp_migrator=… -v mdp_app=<DATABASE_APP_PASSWORD> -f scripts/ci-roles.sql`, puis redémarrer.

Limites de l’offre gratuite : le service s’endort après inactivité (premier accès lent) ; la base gratuite expire après 30 jours (à recréer, ou passer à une offre payante).

## Jeu de démonstration

Pour voir la recette « habitée » : **Actions → « Données de démonstration (recette) » → Run workflow** (`ajouter` ou `retirer`). Le script `scripts/donnees-demo.js` écrit, dans les deux premières communes ouvertes (en arrivée, puis actives), des actualités, des manifestations à venir, des signalements à différents statuts (avec réponse de la mairie) et des idées votées, ainsi que des actualités et manifestations de l’intercommunalité. Les actualités reçoivent une photo (illustrations de `data/demo/`) : le service, seul à détenir les clés du stockage, les envoie et les rattache à son démarrage (`lib/demo.js`) ; le workflow le redémarre si le secret `RENDER_DEPLOY_HOOK` existe, sinon au prochain démarrage. Il refuse toute base qui n’est pas la recette ; rejouer n’ajoute rien ; `retirer` ne supprime que ses propres lignes. Secret utilisé : `RECETTE_DATABASE_URL`.

## Rejouer le déploiement en local

```sh
MDP_LOCAL=… MDP_APP_LOCAL=… docker compose -f deploy/docker-compose.yml up --build
```

## Sauvegarde et restauration (décision 0059)

⛔ Ne pas utiliser `pg_dump` seul : la RLS est forcée, le propriétaire y est soumis. `pg_dump` nu échoue, et `pg_dump --enable-row-security` réussit **avec des tables vides**.

```sh
# Copie (contexte super-admin) + comptes réels de chaque table (tav.dump.lignes.json)
DATABASE_MIGRATOR_URL=… node scripts/sauvegarder.js tav.dump

# Restauration : remplace le contenu de la base, en UNE transaction (décision 0064).
# Vide ou non (Render migre et amorce une base neuve dès qu’elle est rattachée).
DATABASE_MIGRATOR_URL="<base cible>" node scripts/restaurer.js tav.dump
DATABASE_MIGRATOR_URL="<base cible>" node scripts/comparer-restauration.js tav.dump.lignes.json
psql "<base cible>" -v ON_ERROR_STOP=1 -v migrations="$(ls db/migrations/*.sql | wc -l)" -f scripts/verifier-restauration.sql
```

**Recette : chaque nuit, automatiquement** (`.github/workflows/sauvegarde-recette.yml`). Le workflow copie la base, la chiffre, la restaure dans une base jetable, compare les comptes, vérifie la base, puis démarre l’application et vérifie qu’elle sert une commune. Il garde ensuite la copie chiffrée 14 jours. Deux secrets GitHub (Settings → Secrets and variables → Actions) :

| Secret | Valeur |
| --- | --- |
| `RECETTE_DATABASE_URL` | Render → base `tav-recette-base` → **External Database URL**, suivie de `?sslmode=require` (Render refuse une connexion externe non chiffrée) |
| `SAUVEGARDE_PHRASE` | une phrase longue, gardée hors du dépôt (sans elle, la copie est illisible) |
| `RENDER_DEPLOY_HOOK` | facultatif : Render → service `tav-recette` → Settings → *Deploy Hook* (redémarrage après une restauration) |

Récupérer une copie : Actions → « Sauvegarde de la recette » → passage du jour → artefact, puis `gpg -d tav.dump.gpg > tav.dump`.

### Restaurer la recette (décision 0064)

La base gratuite de Render **expire 30 jours après sa création**. Pour la recréer avec ses données :

1. **Render** : recréer la base `tav-recette-base` (Blueprint → *Manual sync*, ou New → PostgreSQL, PostgreSQL 16, Francfort, base `tav`, utilisateur `tav_migrator`). Vérifier que `DATABASE_MIGRATOR_URL` du service `tav-recette` pointe sur elle (le Blueprint la relie ; sinon, la recopier). Laisser le service démarrer une fois : il crée le rôle `tav_app`.
2. **GitHub** : coller l’**External Database URL** de la nouvelle base dans le secret `RECETTE_DATABASE_URL`.
3. **Actions → « Restaurer la recette » → Run workflow** : écrire `RESTAURER` ; laisser « passage » vide pour la dernière sauvegarde réussie.

Le workflow fait une **copie de sécurité** de la base avant d’y toucher (artefact `avant-restauration-…`, 14 jours), restaure en une transaction (un échec ne change rien), compare les comptes, vérifie la base, puis redémarre le service si le secret facultatif `RENDER_DEPLOY_HOOK` existe (Render → service `tav-recette` → Settings → *Deploy Hook*) ; sinon, le redémarrer à la main (*Manual Deploy → Restart service*).

⚠️ Si une sauvegarde de nuit a tourné **après** la recréation, la dernière copie est celle de la base neuve : indiquer dans « passage » le numéro d’un passage d’avant l’expiration (Actions → « Sauvegarde de la recette », le numéro est dans l’adresse : `…/actions/runs/<numéro>`).

Restaurer une base de production en recette est refusé au démarrage (données non fictives).

## Production

Hébergeur : **Scaleway**, tout en un (décision 0053 : produits, dimensionnement, coût, variables). Sauvegardes : celles de la base managée. Domaines : non tranchés (`docs/risques-et-questions.md`). Même image, `APP_ENV=production`.
