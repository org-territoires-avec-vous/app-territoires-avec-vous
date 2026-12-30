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

## Ouvrir une commune de plus en recette

Console de l’intercommunalité → onglet des communes → **Activer** : la commune est servie à `https://<hôte>/<slug>/` et sa fiche est préremplie (mairie, élus, PLU). Préférer ce geste à `RECETTE_COMMUNES`, qui ouvre la commune **sans** préremplir. Puis relancer le jeu de démonstration ci-dessous : seule la nouvelle venue reçoit du contenu.

## Jeu de démonstration

Pour voir la recette « habitée » : **Actions → « Données de démonstration (recette) » → Run workflow** (`ajouter` ou `retirer`). Le script `scripts/donnees-demo.js` écrit, dans **toutes** les communes ouvertes (trois ont un jeu à elles, qui leur reste ; les autres reçoivent un tirage stable dans le fonds commun, dates décalées), des actualités, des manifestations à venir, des signalements à différents statuts (avec réponse de la mairie), des idées votées et des objets trouvés, ainsi que des actualités et manifestations de l’intercommunalité. Les actualités et les objets trouvés reçoivent une photo (illustrations de `data/demo/`) : le service, seul à détenir les clés du stockage, les envoie et les rattache à son démarrage (`lib/demo.js`) ; le workflow le redémarre si le secret `RENDER_DEPLOY_HOOK` existe, sinon au prochain démarrage. Il refuse toute base qui n’est pas la recette ; rejouer n’ajoute rien ; `retirer` ne supprime que ses propres lignes. Secret utilisé : `RECETTE_DATABASE_URL`.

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

**Recette : chaque nuit, automatiquement** (`.github/workflows/sauvegarde-recette.yml`). Le workflow copie la base, la chiffre, la restaure dans une base jetable, compare les comptes, vérifie la base, puis démarre l’application et vérifie qu’elle sert une commune. Il garde ensuite la copie chiffrée 14 jours, puis la note en base (`scripts/noter-sauvegarde.js`) : l’onglet Supervision en affiche la date. Deux secrets GitHub (Settings → Secrets and variables → Actions) :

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

## Production (Scaleway, décisions 0053 et 0081)

Même image, `APP_ENV=production`. Répétée en local le 20 décembre 2026 (base neuve, configuration complète mais fictive) : ce qui suit en est tiré.

### 1. Avant de commencer (porteur)

- Domaine de la plateforme (console) et sous-domaine de chaque commune ; accès à leur zone DNS.
- Plafond de domaines personnalisés par conteneur confirmé par Scaleway (décision 0053).
- Domaine d’envoi des e-mails : SPF, DKIM et DMARC posés **avant** le premier envoi (TEM les exige).
- Registre RGPD, mentions légales et contrat de sous-traitance avec chaque commune signés (modèles : `docs/rgpd/`), et les purges manquantes en place (`docs/rgpd/README.md` §2).

### 2. Ressources (région `fr-par`)

1. **Managed Database PostgreSQL 16** (DB-DEV-S), sauvegardes automatiques activées. Créer `tav_migrator` (propriétaire de la base) ; `tav_app` est créé au démarrage (`DATABASE_APP_PASSWORD`), sinon `scripts/ci-roles.sql` une fois.
2. **Object Storage** : un compartiment privé ; clé d’API limitée à ce compartiment, **avec** le droit de modifier sa règle CORS (posée au démarrage).
3. **Transactional Email** : domaine d’envoi vérifié, identifiants SMTP.
4. **Container Registry** privé : y pousser l’image (`docker build -t … . && docker push …`).
5. **Serverless Container** : 0,5 vCPU, 1 Go, port `3000`, **instances minimales = 1** (les tâches planifiées tournent dans le processus : à 0, plus de publications ni de supervision).

### 3. Variables du conteneur

| Variable | Valeur |
| --- | --- |
| `APP_ENV` | `production` |
| `TRUST_PROXY` | **nombre de proxys** devant le conteneur : démarrer avec `1`, ouvrir `https://<console>/sante/proxy`, recopier `sauts`, redémarrer ; `ip` doit alors être votre adresse publique. **Obligatoire** : absente, tous les habitants partagent une seule limite de débit ; `true` est **refusée**, le client choisirait son adresse (décision 0094) |
| `PLATFORM_ADMIN_HOST` | hôte de la console, sans `https://` |
| `DATABASE_MIGRATOR_URL`, `DATABASE_APP_PASSWORD` | ou `DATABASE_URL` si `tav_app` existe déjà. ⚠️ Connexion TLS à la base non répétée (pas de base Scaleway en local) : la vérifier au premier démarrage |
| `SUPER_ADMIN_EMAIL` | premier super-admin |
| `SMTP_URL`, `MAIL_FROM` | TEM (`smtps://…:465`) ; `MAIL_FROM` sur le domaine vérifié |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | `npx web-push generate-vapid-keys` **une seule fois** : changer de clés désabonne tous les habitants |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | `https://s3.fr-par.scw.cloud`, `fr-par`, … |
| `HEBERGEUR_NOM`, `HEBERGEUR_ADRESSE` | mentions légales |
| `EXPLOITANT_NOM`, `EXPLOITANT_ADRESSE`, `EXPLOITANT_REPRESENTANT` (et `EXPLOITANT_SIREN`) | cocontractant du contrat de sous-traitance (décision 0095). Le démarrage est aussi refusé tant que `data/contrats/sous-traitance.md` est au statut `projet` |
| `SUPERVISION_EMAIL` | destinataire du mail quotidien et des alertes |
| `MISTRAL_API_KEY`, `MISTRAL_BUDGET_MENSUEL_EUR`, `MISTRAL_PRIX_ENTREE_EUR`, `MISTRAL_PRIX_SORTIE_EUR` | sans clé, MEL répond par FAQ et arbre seulement |
| `METEOFRANCE_VIGILANCE_URL`, `OPENAGENDA_API_KEY` | facultatifs (vigilance, agendas) |

⛔ `RECETTE_SIREN` et `RECETTE_COMMUNES` sont **refusées** en production. Au démarrage, `lib/config-production.js` contrôle tout cela : une variable obligatoire absente **arrête** le service, avec la liste de ce qui manque (sans jamais afficher de valeur) ; une facultative produit un avertissement. Constat de la répétition : sans `SMTP_URL`, la demande de connexion répondait « envoyé » et le code n’allait nulle part.

### 4. Premier démarrage

1. Journaux attendus : migrations, `environnement : production`, **aucun** amorçage fictif, règle CORS posée.
2. `https://<console>/sante` → `ok` ; `/sante/proxy` → `ip` = votre adresse publique (décision 0094) ; en-têtes `Strict-Transport-Security` et `Content-Security-Policy` présents (décision 0078).
3. `https://<console>/connexion` avec `SUPER_ADMIN_EMAIL` : le code arrive par e-mail (vérifier qu’il n’est pas en indésirables : SPF/DKIM).
4. Console du super-admin → ouvrir le territoire (SIREN), puis les communes.

### 5. Domaine d’une commune

1. DNS de la commune : `CNAME` du sous-domaine vers l’hôte du conteneur (un enregistrement `CAA` éventuel doit autoriser Let’s Encrypt).
2. Scaleway → conteneur → **Domaines personnalisés** → ajouter l’hôte (certificat délivré automatiquement).
3. Rattacher l’hôte à la commune, depuis un poste qui atteint la base :

   ```sh
   PLATFORM_ADMIN_HOST=<console> DATABASE_URL=… node scripts/ajouter-domaine.js <hôte> <slug-commune> <e-mail du super-admin>
   ```

   Le script refuse un hôte invalide, l’hôte de la console, un hôte déjà pris par une autre commune ou qui porte des adresses provisoires ; il écrit au journal d’administration ; rejouer ne change rien.
4. **Redémarrer** le service : la règle CORS du stockage inclut alors l’hôte (sinon les envois de photos échouent depuis ce domaine). L’hôte répond au plus tard une minute après (cache de résolution).

### 6. Ensuite

- Restauration testée **avant** d’ouvrir aux habitants : `scripts/sauvegarder.js` puis `scripts/restaurer.js` vers une base jetable, comptes comparés (décision 0059).
- Render (recette) passe sur `develop` ; `main` = production. Mettre à jour la règle de fusion de `CLAUDE.md` le même jour.
