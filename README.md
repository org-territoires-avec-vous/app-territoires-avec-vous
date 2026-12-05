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

Rôles de développement : `psql -d tav -v mdp_migrator=… -v mdp_app=… -f scripts/ci-roles.sql`. Tests contre la base : `DATABASE_MIGRATOR_URL=… npm run test:db` (sautés sans cette variable ; `EXIGER_BASE=1` les rend obligatoires, comme en CI).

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
