# Architecture cible — Territoire Avec Vous

Proposition d’architecte, non implémentée. Les décisions sont détaillées dans `docs/decisions/`, le modèle de données dans `docs/schema.sql`.

## 1. Vue d’ensemble

```
Habitant (PWA)            Admins (console)
beaugency.avecvous.fr     même origine, /admin
app.mairie-x.fr
        │  HTTPS
        ▼
┌─────────────────────────────────────────────┐
│ Proxy TLS (Caddy, certificats à la demande)  │  ← autorise seulement les domaines connus en base
└─────────────────────────────────────────────┘
        ▼
┌─────────────────────────────────────────────┐
│ Serveur Node (Express) — une seule image     │
│  • résout la commune par le Host             │
│  • sert la PWA (coquille + manifest + SW)    │
│  • API /api/*  • console /admin              │
│  • tâches planifiées (verrou PostgreSQL)     │
└─────────────────────────────────────────────┘
   │            │             │            │
PostgreSQL   Stockage S3    Mistral     SMTP (UE)
(RLS)        (fichiers)     (MEL)       (liens, mails)
   │
Redis (cache facultatif)
```

Une seule base de code, une seule image Docker, déployable sur n’importe quel hôte Node + PostgreSQL. Cible : Scaleway (France).

## 2. Résolution de la commune

1. Chaque requête lit `Host` **et le début du chemin** → table `domaine` (cache mémoire 60 s) → `{territoire_id, commune_id, chemin}`. Deux formes d’adresse, le même code (décision 0015) :
   - domaine propre ou de la plateforme : `app.beaugency.fr/` ;
   - adresse partagée, commune dans le chemin : `recette…/rozieres-en-beauce/`. Le chemin sert de portée au manifest et au service worker : chaque commune reste une application installable distincte, avec ses abonnements.
2. Adresse inconnue → 404 générique (aucune donnée servie).
3. Le contexte est posé dans la transaction PostgreSQL (`app.territoire_id`, `app.commune_id`, `app.role`) : la base filtre elle-même (RLS).
4. BF-35 (phase 2) : le sélecteur « Autres communes » passe la commune consultée en paramètre d’API ; la commune d’installation reste celle du domaine.

## 3. Frontend

- PWA en JavaScript sans framework (héritage MAT, Lighthouse 100), en **modules ES** assemblés par **esbuild** avec noms de fichiers hachés : la classe de bugs `?v=` de MAT disparaît.
- **Coquille unique**, rendue par le serveur avec la configuration de la commune injectée : nom, couleurs (variables CSS), tuiles, modules. Aucun texte propre à une commune dans le code.
- **Manifest par commune** : `GET /manifest.webmanifest` généré (nom « [Commune] Avec Toi », icônes depuis le logo, `theme_color`).
- **Service worker par origine** (une origine = une commune) : précache des fichiers hachés, réseau d’abord pour l’API, consultation hors ligne des dernières pages vues.
- Accueil (décision 0033) : bandeau de la commune (date, fête du jour, version et nouveautés, installations, logo, essentiel — décision 0034), rubriques de tuiles ; chaque tuile ouvre un écran. Bureau (≥ 1024 px, décision 0074) : même coquille, la mise en page de MAT (bandeau sur la photo de la commune, barre des rubriques, trois colonnes de cartes).
- Accessibilité : tailles de MAT, texte ≥ 12 px, cibles ≥ 24 px (décision 0045), palette contrôlée (AA vérifié en CI), mode simplifié senior, apostrophe typographique ’ dans tous les libellés (contrôle en CI).
- Console admin : même dépôt, entrée `/admin`, chargée seulement après connexion. Trois vues selon le rôle : commune, territoire, plateforme.

## 4. Backend

- Node 22 LTS, Express 5, `pg` (sans ORM), migrations SQL versionnées.
- Découpage repris de MAT : `app.js` (construit l’app, testable) / `server.js` (écoute, tâches).
- Couches : `routes/` (HTTP, validation) → `services/` (métier) → `db/` (requêtes, toujours via `withContext`).
- `withContext(pool, ctx, fn)` (`db/contexte.js`) ouvre une transaction, appelle `set_config(..., true)` puis exécute `fn({ query })`. Le pool est **opaque** hors de ce module ; **aucune requête hors de ce helper** (`scripts/check-sql.js`, en CI).
- Routes de la console déclarées dans le registre `ROUTES_ADMIN` (`routes/admin.js`) avec leurs rôles : 401 sans session, 403 pour un rôle non autorisé, 404 pour une ressource d’une autre commune (filtrée par la RLS, jamais 403 qui confirmerait son existence). Le registre est parcouru par les tests.
- Tâches planifiées dans le processus, protégées par `pg_try_advisory_lock` : une seule instance exécute chaque tâche, sans service externe.
- Arrivée d’une commune (décision 0030) : « importée » → « en arrivée » (activation par le territoire, préremplissage) → « active » (fin du formulaire d’arrivée, étapes obligatoires vérifiées en base).
- Supervision (décision 0028) : mail quotidien aux super-admins, contrôle toutes les 5 min (erreurs, budget Mistral, taille et disponibilité de la base), alertes une seule fois par clé ; anomalies remontées depuis chaque espace admin.
- Toute la configuration en variables d’environnement (`.env.example` versionné, sans valeur secrète).

| Variable | Rôle |
| --- | --- |
| `DATABASE_URL` | Connexion du rôle applicatif `tav_app` |
| `DATABASE_MIGRATOR_URL` | Rôle propriétaire, migrations seulement |
| `MIGRER_AU_DEMARRAGE`, `DATABASE_APP_PASSWORD`, `SUPER_ADMIN_EMAIL` | Démarrage de l’image (décision 0032) : préparation de la base par le rôle propriétaire, mot de passe de `tav_app` (`DATABASE_URL` en est déduite si vide), super-admin |
| `RECETTE_SIREN`, `RECETTE_COMMUNES`, `RECETTE_ADMIN_TERRITOIRE` | Recette seulement : territoire fictif importé, communes ouvertes, admin du territoire |
| `TRUST_PROXY` | Proxy devant le serveur : vide = local (Caddy) ; sinon le **nombre** de proxys, lu sur `/sante/proxy` (`true` refusée en production, décision 0094). **Obligatoire en production** (`loopback` derrière Caddy) : sans elle, tous les habitants partagent l’adresse IP du proxy, donc une seule limite de débit (décision 0081) |
| `REDIS_URL` | Facultatif |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Fichiers |
| `S3_CORS_ORIGINES` | Adresses autorisées à envoyer des fichiers, en plus de `PLATFORM_ADMIN_HOST` (règle CORS posée au démarrage) |
| `MISTRAL_API_KEY`, `MISTRAL_MODEL`, `MISTRAL_BUDGET_MENSUEL_EUR`, `MISTRAL_PRIX_ENTREE_EUR`, `MISTRAL_PRIX_SORTIE_EUR` | MEL (sans l’un d’eux, MEL répond sans IA : FAQ et arbre) |
| `SMTP_URL`, `MAIL_FROM` | E-mails |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Notifications |
| `PLATFORM_ADMIN_HOST` | Domaine de la console plateforme |
| `APP_ENV` | `recette` ou `production` |
| `ANNUAIRE_API_URL`, `GPU_API_URL` | Facultatives : autre adresse de l’Annuaire de l’administration ou du Géoportail de l’Urbanisme (vide = adresse officielle) |
| `RNE_API_URL` | Répertoire national des élus, gabarit avec `{insee}` ; vide = source « non configurée », nommée dans la console |
| `EXPLOITANT_NOM`, `EXPLOITANT_ADRESSE`, `EXPLOITANT_REPRESENTANT`, `EXPLOITANT_SIREN` | Cocontractant du contrat de sous-traitance accepté par les mairies (décision 0095) ; les trois premières obligatoires en production, vides = aucun contrat proposé |
| `HEBERGEUR_NOM`, `HEBERGEUR_ADRESSE` | Hébergeur affiché dans les mentions légales de chaque commune ; vides = « indisponible » |
| `SUPERVISION_BASE_LIMITE_MO`, `SUPERVISION_EMAIL`, `SUPERVISION_DEPOT`, `GITHUB_TOKEN` | Supervision (T19) : limite de la base (alerte à 90 %), adresse de secours si la base est injoignable, dépôt dont on relève les tests ; vides = « non configuré » |
| `OPEN_METEO_API_KEY` | Facultative : clé Open-Meteo (offre payante, adresse « customer-api ») ; sans elle, l’API gratuite, et MET Norway en repli |
| `MET_NORWAY_URL`, `OPEN_METEO_URL`, `OPEN_METEO_AIR_URL`, `GEO_API_URL`, `GEORISQUES_API_URL`, `VIGIEAU_API_URL` | Facultatives : autre adresse d’Open-Meteo (prévisions, qualité de l’air), de l’API Géo (nom du département), de Géorisques (GASPAR) ou de VigiEau (vide = adresse officielle) |
| `OVERPASS_URL` | Facultative : autre adresse du service Overpass d’OpenStreetMap, d’où viennent les enseignes des stations-service (vide = `overpass.openstreetmap.fr`, instance d’OpenStreetMap France ; `overpass-api.de` coupe les connexions des centres de données) |
| `METEOFRANCE_VIGILANCE_URL`, `METEOFRANCE_API_TOKEN` | Flux de vigilance Météo-France (DPVigilance) et sa clé ; sans adresse, la vigilance et les crues sont « non configurées » |

## 5. Données

- PostgreSQL 16 managé (Scaleway, France). Modèle Plateforme → Territoire (SIREN) → Commune (INSEE). Chaque ligne porte `territoire_id` et, sauf donnée du territoire, `commune_id`.
- **RLS forcée** sur toutes les tables métier ; le rôle applicatif n’a pas `BYPASSRLS` ; un contexte absent ne renvoie rien.
- Contenus du canal « Territoire » : `commune_id` nul, `canal = 'territoire'`, visibles dans les communes ciblées (BF-06).
- Statistiques : agrégats par jour et par commune, mis à jour par buffer mémoire et upsert toutes les 5 min (pattern MAT), sans identifiant d’appareil conservé.
- RGPD : **chaque commune est responsable de traitement** de ses données ; l’exploitant est sous-traitant.
- Rétentions RGPD appliquées par des purges : questions MEL 30 j (`app.purger_mel`) ; signalements et idées 1 an après clôture/réponse, abonnements invalides 30 j, sessions expirées, journal des admins et anomalies 1 an (`app.purger_rgpd`, décision 0082, chaque heure). Durées : `docs/rgpd/README.md` §2.

## 6. Fichiers

Stockage objet compatible S3. Clés `t/{siren}/c/{insee}/{type}/{uuid}.{ext}`. Envoi direct du navigateur par URL présignée (5 min), après compression côté client ; le serveur vérifie type et taille en relisant l’objet, puis enregistre la ligne `media`. Lecture publique pour les contenus publiés, URL présignée pour les pièces privées (photos de signalement).

## 7. Authentification

- Habitant : aucun compte. Suivi d’un signalement par jeton individuel (pattern MAT `notify:token`).
- Admins : lien envoyé par e-mail, valable 15 min, à usage unique, **sur l’adresse où il a été demandé** (hôte + chemin, décision 0019), stocké haché ; ouvert par un GET qui ne consomme rien, validé par un POST. Session en cookie `HttpOnly; Secure; SameSite=Lax; Path=<adresse>`, 30 jours glissants, révocable.
- Rôles : `admin_commune`, `admin_territoire`, `super_admin`, attribués par portée. Toute action d’un admin du territoire dans un espace communal est écrite dans `journal_admin`.

## 8. MEL

1. Normalisation (moteur MAT repris).
2. FAQ en base : commune, puis territoire, puis plateforme (règles nationales issues des `DIRECT_RULES`).
3. Arbre de décision de la commune (en base, une seule copie).
4. Cache des réponses par commune.
5. Mistral (seul fournisseur ; aucune lecture de PDF externe comme le REMI de MAT : les horaires de cars et de trains viennent des données ouvertes GTFS, décision 0062), avec contexte limité à la fiche commune, à la FAQ et aux informations du territoire ; budget mensuel plafonné.
6. Chaque question est journalisée 30 jours avec son origine (`faq`, `arbre`, `cache`, `ia` à vérifier, `aucune`) pour le mail de correction (BF-55). « Corriger » crée l’entrée de FAQ. Détail : décision 0027.

## 9. Environnements et CI

| Branche | Environnement | Déploiement |
| --- | --- | --- |
| `develop` (`main` tant qu’aucune production n’existe) | Recette : Render, région Francfort, offre gratuite (décision 0016), **données fictives uniquement** | Automatique si la CI est verte |
| `main` | Production : Scaleway, Paris (décision 0053) — Serverless Containers, PostgreSQL managé, Object Storage, TEM | Manuel, après recette, bloqué si un test échoue |

Socle en place (T01) : contrôles d’apostrophe et de `.env.example`, tests sans service, PostgreSQL 16 et migrations, gitleaks (décision 0017) ; détail dans `README.md`.

Pipeline GitHub Actions cible : lint et contrôles (apostrophe, aucune requête hors `withContext`, aucun secret) → **tests de cloisonnement** → tests d’API par rôle → tests unitaires → E2E Playwright sur deux communes fictives (réseau externe coupé) → audit d’accessibilité → build de l’image → déploiement.
Sauvegardes : production, celles de la base managée (décision 0053) ; recette, copie chaque nuit **restaurée aussitôt et comptée table par table** (`sauvegarde-recette.yml`, décision 0059). ⛔ `pg_dump` seul ne sauvegarde pas une base à RLS forcée : `scripts/sauvegarder.js`.

## 10. Reprise de Mézières

Construit en parallèle. Bascule **seulement quand les fonctions propres à MAT** (conseil municipal, carte 3D, « Le saviez-vous ? », guide d’arrivée…) **sont reprises en modules optionnels** ; Meung-sur-Loire et Rozières-en-Beauce partent sans attendre. Ne sont pas repris : Facebook, le jeu, l’atelier fichiers. Bascule après recette : `mezieres-lez-clery.fr` pointe vers la plateforme. Même origine et mêmes clés VAPID ⇒ installations et abonnements conservés. Les contenus sont migrés par script, une seule fois.
