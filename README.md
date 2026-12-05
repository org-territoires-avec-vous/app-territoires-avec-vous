# Territoires Avec Vous

Plateforme citoyenne multi-communes issue de MAT (Mézières Avec Toi). Conception : `docs/` ; règles : `CLAUDE.md`.

## Démarrer

Node 22 LTS (`.nvmrc`).

```bash
npm ci
npm test          # aucun service externe requis
npm run check     # apostrophe typographique et .env.example
npm start         # GET /sante
```

Configuration : copier `.env.example` en `.env` ; les secrets y restent vides et se renseignent chez l’hébergeur.

## Base de données

Migrations SQL numérotées dans `db/migrations/` (`0001_mot_cle.sql`), appliquées par `npm run migrate` avec le **rôle propriétaire** (`DATABASE_MIGRATOR_URL`), jamais avec `tav_app`.

- une migration = une transaction, enregistrée dans `migration.appliquee` ;
- rejouable : une migration déjà appliquée est sautée ;
- une migration appliquée puis modifiée est **refusée** : on ajoute une migration, on ne réécrit pas l’histoire.

Rôles de développement : `psql -d tav -v mdp_migrator=… -v mdp_app=… -f scripts/ci-roles.sql`. Tests contre la base : `DATABASE_MIGRATOR_URL=… DATABASE_URL=… npm run test:db` (sautés sans ces variables ; `EXIGER_BASE=1` les rend obligatoires, comme en CI).

### Schéma (T03)

`db/migrations/0002_schema.sql` met en œuvre `docs/schema.sql` avec les écarts de la décision 0018. Le rôle `tav_app` doit exister avant la migration (droits accordés à la fin). Contrôles (`tests/db/schema.test.js`, rôle `tav_app`) :

- `tav_app` : ni `BYPASSRLS`, ni superutilisateur, ni propriétaire d’une table ou d’une fonction, membre d’aucun rôle ; ne crée rien dans `public` ; aucun accès direct à `lien_connexion`/`session` ; journal en ajout seul ;
- toute FK vers une donnée communale est composite (`tests/db/cloisonnement/fk.js`, détecteur auto-vérifié) ;
- `app.resoudre_domaine` répond sans contexte ; `app.suivi_signalement` ne vaut que sur sa commune.

### Tests de cloisonnement (`tests/db/cloisonnement.test.js`, T02)

Ils tournent avec le rôle **`tav_app`** (`DATABASE_URL`), jamais avec le propriétaire, dans une transaction annulée à la fin : rien ne reste en base.

- Jeu de données (`tests/db/cloisonnement/jeu.js`) : 2 territoires, 3 communes fictives (A et B dans T1, C dans T2), une ligne par table métier et par commune (par territoire pour les données du territoire), chargé en contexte `super_admin`.
- Pour chaque table et chaque contexte (`admin_commune`, `admin_territoire`, `public`) : 0 ligne lue, modifiée ou supprimée hors de son périmètre ; tout `INSERT` hors périmètre refusé **par la RLS** (code `42501`, pas une autre contrainte).
- Sans contexte : 0 ligne dans toute table métier.
- Catalogue (`tests/db/cloisonnement/rls.js`) : toute table de `public` a la RLS activée, **forcée** et au moins une politique, sauf les référentiels de la plateforme listés dans `EXEMPTEES` — qui ne peuvent porter ni `territoire_id` ni `commune_id`. Le détecteur est lui-même vérifié sur des tables temporaires fautives.
- Une nouvelle table doit être ajoutée au jeu : sinon la suite échoue.
- Seule exception de lecture voulue : la liste des communes et les déchetteries du territoire (`lectureTerritoire`, BF-35) — l’écriture reste cloisonnée.

## Tests

`npm test` lance chaque `tests/**/*.test.js` dans son propre processus (`scripts/run-tests.js`), pas via `node --test` : son IPC plante au hasard sur Node 22.23.x (leçon MAT).

## CI (`.github/workflows/ci.yml`)

| Job | Vérifie |
| --- | --- |
| Contrôles et tests | `npm ci`, apostrophe, `.env.example`, `npm test` |
| PostgreSQL 16 et migrations | rôles, migrations appliquées deux fois, tests contre la base |
| Aucun secret (gitleaks) | auto-contrôle du détecteur, puis tout l’historique (décision 0017) |

Pour qu’un échec **bloque** la fusion, ces trois jobs doivent être déclarés obligatoires dans la protection des branches `main` et `develop`.

### Contrôle d’apostrophe

`scripts/check-apostrophe.js` refuse l’apostrophe droite (et `&#39;`, `&apos;`) dans les libellés :

- `i18n/**/*.json` : toutes les valeurs de type chaîne (pas les clés) ;
- `gabarits/**/*.html` : le texte et les attributs lus (`alt`, `title`, `aria-*`, `placeholder`, `content`, `label`), hors scripts, styles et commentaires.

### Contrôle de `.env.example`

`scripts/check-env.js` exige que `.env.example` liste toutes les variables du tableau de `docs/architecture.md` §4 et toutes celles lues par le code, qu’une variable secrète (`*_SECRET`, `*_KEY`, `*_PRIVATE`…) y reste vide et qu’aucune URL n’y porte d’identifiants.
