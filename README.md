# Territoire Avec Vous

Plateforme citoyenne multi-communes issue de MAT (Mézières Avec Toi). Conception : `docs/` ; règles : `CLAUDE.md`.

## Démarrer

Node 22 LTS (`.nvmrc`).

```bash
npm ci
npm test          # aucun service externe requis
npm run check     # apostrophe, .env.example, aucune requête hors withContext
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
| Contrôles et tests | `npm ci`, apostrophe, `.env.example`, SQL hors `withContext`, `npm test` |
| PostgreSQL 16 et migrations | rôles, migrations appliquées deux fois, tests contre la base, E2E Chromium |
| Aucun secret (gitleaks) | auto-contrôle du détecteur, puis tout l’historique (décision 0017) |

Pour qu’un échec **bloque** la fusion, ces trois jobs doivent être déclarés obligatoires dans la protection des branches `main` et `develop`.

### Accès à la base et routes admin (T04)

- `withContext(pool, ctx, (q) => q.query(…))` (`db/contexte.js`) est la **seule** porte vers la base : contexte RLS posé par transaction, effacé au `COMMIT`/`ROLLBACK` (testé sur une connexion unique du pool, y compris après une erreur). Un contexte invalide (rôle inconnu, identifiant mal formé, commune manquante) lève une erreur au lieu de devenir un contexte vide.
- `scripts/check-sql.js` (dans `npm run check`) refuse hors de `db/contexte.js` et `db/migrate.js` : l’import de `pg`, `.connect(`, la construction d’un pool, et `.query(` sur autre chose que la poignée `q`.
- Toute route admin est déclarée dans `ROUTES_ADMIN` (`routes/admin.js`) avec ses rôles ; `tests/db/acces.test.js` parcourt le registre : 401 sans session, 403 pour chaque rôle non autorisé, 404 pour une ressource d’une autre commune ou d’un autre territoire. L’identité vient d’un `authentifier(req)` injecté dans `construireApp` (session réelle : T07).

### Adresses, coquille et manifest (T05)

- Toute requête qui n’est ni `/sante`, ni `/tls`, ni `/api` est résolue par **(Host, début du chemin)** → `app.resoudre_domaine` (`lib/resolution.js`, cache 60 s). Adresse inconnue, commune importée ou suspendue : 404 et un message générique, sans donnée. `/commune-a` est redirigé vers `/commune-a/`.
- Sous l’adresse de la commune : la coquille (`gabarits/coquille.html`), `manifest.webmanifest` (nom, icône, couleur de la palette ; `id`, `scope` et `start_url` = l’adresse), `sw.js` (portée = l’adresse, `no-cache`), `icone.svg`, `icone.png` (icône de la commune tirée du logo, sinon générique ; `apple-touch-icon`, décision 0048). Bandeau d’installation de MAT et étapes par plateforme. Sans identité saisie : « [Commune] Avec Toi » et **aucune** couleur (rien d’inventé).
- `GET /tls/autorise?domain=…` : 200 si l’hôte est en base, 404 sinon ; appelé par Caddy avant chaque certificat (`deploy/Caddyfile`).
- E2E (`npm run test:e2e`, Playwright, réseau externe coupé par `tests/e2e/reseau.js`) : deux communes sur la même adresse sont deux applications installables (aucune erreur d’installabilité Chrome), deux service workers, deux `PushManager`. L’abonnement push réel exige le service push du navigateur : vérifié en recette (T21).

### Référentiel des communes (T06)

- `npm run import:epci -- <SIREN> [--fictif]` ou `POST /api/admin/referentiel/epci/:siren` (super-admin seul) : geo.api.gouv.fr (`lib/geo.js`) → territoire et communes (`lib/referentiel.js`), en une transaction. Coordonnées = **mairie** (champ `mairie`), jamais le centre géométrique ; absentes ⇒ `NULL`.
- Second import : aucun doublon (clé : SIREN, code INSEE), données officielles mises à jour ; statut et adresse (`slug`) conservés. Une commune rattachée à un autre territoire n’est pas déplacée (`conflits`) ; une commune disparue n’est pas supprimée (`absentes`).
- Données officielles (INSEE, nom, codes postaux, population, coordonnées, département, territoire) **verrouillées** par un déclencheur (migration 0004) : seuls l’import (`systeme`) et le super-admin les modifient ; l’admin du territoire change le statut, pas le reste.
- Tests sans réseau : réponses enregistrées pour un EPCI fictif (`tests/fixtures/geo-epci.js`) ; l’appel réel est vérifié en recette.

### Connexion des admins (T07, décisions 0006 et 0019)

- Toute requête (hors `/sante`, `/tls`) est rattachée à une **adresse** (`lib/adresse.js`) : hôte + chemin de la commune, ou `PLATFORM_ADMIN_HOST`. Le chemin est retiré de `req.url` : `/commune-a/api/admin/journal` atteint la route `/api/admin/journal` dans le contexte de la commune A.
- `GET /connexion` → `POST /connexion/demande` : réponse **identique** que l’adresse e-mail soit connue ou non (et envoi sans attente) ; 429 au-delà de 5 demandes par heure et par adresse e-mail, ou 30 par IP (empreintes dans `limite_connexion`, purgées à l’heure).
- `GET /connexion/lien?jeton=…` affiche un bouton ; `POST /connexion/lien` consomme le lien : 15 minutes, usage unique, **sur son adresse seulement**. Session : cookie `tav_session` `HttpOnly; Secure; SameSite=Lax; Path=<adresse>`, **un an glissant** (migration `0039_session_un_an.sql`, porteur, 13 décembre 2026) : chaque passage repousse l’échéance en base et toute lecture (`GET`) d’un admin reconnu renvoie le cookie avec une durée pleine (`renouvelerSession`, `lib/session.js`) ; `POST /connexion/fin` la révoque en base.
- Le rôle dépend de l’adresse (`app.role_sur_adresse`) : admin de la commune, sinon du territoire ; super-admin sur l’adresse de la plateforme, et sur celle d’une commune **en contrôle** : rôle de la mairie (ou de l’intercommunalité par `?console=territoire`), bandeau, chaque action journalisée comme une intervention (décision 0071, migration `0051`). Utilisateur désactivé ⇒ plus aucune session.
- **Code à 6 chiffres** (décision 0061, migration 0036) : le mail porte aussi un code, saisi dans la page de la demande (`POST /connexion/code`) ; il ne vaut qu’avec le jeton de cette demande (champ caché), sur cette adresse, 15 minutes, 5 essais. La session s’ouvre ainsi dans le navigateur de l’élu, pas dans celui de sa messagerie.
- **Choix de la console** : `GET /admin?console=commune|territoire` pose le cookie `tav_console` (adresse d’une commune seulement), qui ne fait qu’ordonner les rôles détenus. La barre de la console liste « Vos consoles » (`app.mes_consoles`, rien sans session valide) quand il y en a plusieurs ; la plateforme et les autres communes s’ouvrent à leur adresse (une connexion de plus). Lien **« Espace élus »** en pied de page de l’application. Tests : `tests/db/connexion.test.js`, `tests/db/acces-consoles.test.js`.
- Liens, sessions et demandes ne sont accessibles à `tav_app` que par des fonctions `SECURITY DEFINER` (migration 0005). E-mails : `SMTP_URL`, `MAIL_FROM` (`lib/mail.js`) ; en test, `envoyerMail` est remplacé.

### Console du territoire (T08, décisions 0012 et 0020)

- Routes `ROUTES_TERRITOIRE` (`routes/territoire.js`), rôle `admin_territoire` : `GET /api/admin/territoire/communes` ; `POST …/communes/:id/activer` (importée ou suspendue → en arrivée) ; `POST …/communes/:id/admins` `{email, nom}` (rôle `admin_commune`, e-mail d’invitation avec l’adresse de la commune ; 409 si la commune n’a pas encore d’adresse) ; `POST /api/admin/territoire/publications` `{titre, corps, type?, communes?}` (canal « Territoire », sans `communes` = toutes) ; `POST …/communes/:id/publications/:publication/archiver`.
- Toute action sur une commune passe par `intervenir()` (`lib/intervention.js`) : contexte RLS de la commune, ligne `journal_admin` (`intervention = true`) dans la même transaction ; une requête refusée (4xx) n’est pas journalisée.
- La base refuse à l’admin du territoire, même en intervention : publier dans le fil d’une commune, écrire tuiles, préférences ou relais, créer un super-admin ou un admin du territoire (migration 0006, `tests/db/territoire.test.js`).

### Fiche commune et préremplissage (T10, décision 0021)

- À l’activation (et sur `POST /api/admin/territoire/communes/:id/preremplir`), trois sources sont interrogées **hors transaction** (`lib/sources-fiche.js`) : Annuaire de l’administration (adresse, téléphone, e-mail, horaires de la mairie), Répertoire national des élus (nom, prénom, fonction — rien d’autre), Géoportail de l’Urbanisme (RNU ou non, zone au point de la mairie, lien du règlement). Les coordonnées géographiques et codes postaux viennent du référentiel (T06).
- Une source en panne n’empêche pas l’activation : elle est nommée dans la réponse et dans `commune_fiche.sources` (`ok`, `vide`, `indisponible`, `non_configuree`). Le RNE n’a pas d’adresse par défaut : renseigner `RNE_API_URL` (gabarit avec `{insee}`) ; l’adresse relevée (API tabulaire de data.gouv.fr, conseillers municipaux, `page_size=200`) est dans `render.yaml`. Une réponse sur plusieurs pages est refusée (liste tronquée = élus disparus sans le dire).
- Chaque champ prérempli porte sa source et l’état `a_verifier` (`commune_fiche.provenance`) jusqu’à `POST /api/admin/fiche/valider` `{champs}` par la mairie ; un champ vérifié n’est plus jamais écrasé. Lecture : `GET /api/admin/fiche` (mairie), `GET /api/admin/territoire/communes/:id/fiche` (territoire). Un champ sans valeur ni source est `indisponible`.
- Tests sans réseau : `tests/fixtures/sources-fiche.js` (formats réels, données fictives), `tests/sources-fiche.test.js`, `tests/db/fiche.test.js`.

### Fichiers (T11, décision 0007)

- `lib/s3.js` : URL présignées AWS Signature V4 sans dépendance (vérifiées sur le vecteur officiel AWS), adresses par chemin `{S3_ENDPOINT}/{S3_BUCKET}/{clé}`. Variables `S3_*` incomplètes ⇒ routes de fichiers en 503 (jamais d’URL inventée).
- `POST /api/admin/fichiers/envoi` `{usage, type, taille}` → PUT présigné de **5 minutes**, clé `t/{siren}/c/{insee}/{usage}/{uuid}.{ext}`, type et visibilité (`x-amz-acl`) signés. Usages : `publication` et `document` (publics), `signalement` (**privé**). Maximum : 2 Mo par image, 10 Mo par PDF.
- `POST /api/admin/fichiers/confirmer` `{cle, texte_alt}` : le serveur relit l’objet (taille, type, premiers octets) ; trop lourd, type refusé ou contenu incohérent ⇒ **objet supprimé** et refus (413/415). Sinon ligne `media`.
- `GET /api/admin/fichiers/:id/url` : URL présignée (5 min) pour un média privé, adresse publique sinon. Le compartiment doit refuser la lecture anonyme des objets `private` (comportement par défaut de S3).
- `public/compression.js` (servi à l’adresse de chaque commune) : redimensionne à 1600 px, réencode en WebP (JPEG à défaut), sans métadonnées ; une photo de 8 Mo part à moins de 1 Mo (`tests/e2e/compression.test.js`).
- Règle CORS du compartiment posée **par l’application au démarrage** (`scripts/demarrer.js`, PUT `?cors` signé) pour `PLATFORM_ADMIN_HOST` et `S3_CORS_ORIGINES` : sans elle, le navigateur refuse l’envoi (« Failed to fetch »). Un échec est journalisé, le service démarre quand même.
- Tests sans service externe : faux S3 local qui exige et vérifie les signatures (`tests/fixtures/faux-s3.js`).

### Identité de la commune (T09, décision 0011)

- Palette fermée de 12 couleurs (`lib/palette.js`, insérée par la migration 0008) : chaque couleur a ses déclinaisons claire et sombre (`principale`, `sur_principale`, `texte`, `fond`), vérifiées AA en CI (`tests/palette.test.js` : texte 4,5:1, grands textes et composants 3:1).
- `GET`/`PUT /api/admin/identite` (mairie) : `{nom_app, nom_court, palette, logo_media, photo_media}`. La couleur est un **code** de la palette (clé étrangère en base : aucune saisie libre) ; logo et photo sont des médias **publics** de la commune (usage `identite` de l’envoi de fichiers).
- La coquille et le manifest relisent l’identité à chaque requête : nom, logo (icône `{base}logo`, redirection vers le stockage), photo d’accueil (texte de remplacement saisi, sinon décorative) et couleurs en variables CSS, claires et sombres.

### Actualités, agenda, notifications (T13, décisions 0012 et 0022)

- Mairie (`routes/publications.js`) : `POST /api/admin/publications` (publiée, brouillon avec `brouillon: true`, programmée avec `publie_le` futur ; `notifier`), `POST …/:id/archiver`, `GET /api/admin/publications`, `POST /api/admin/relais` `{publication, relayer}` (un lien, jamais une copie), `PUT /api/admin/preferences` `{bandeau_territoire, agenda_ical_url, agenda_openagenda, rayon_evenements_km}` (rayon de 1 à 100 km, décision 0054 ; OpenAgenda : identifiant ou adresse qui le contient, décision 0066), `POST /api/admin/agenda/importer` (iCal), `POST /api/admin/agenda/openagenda/importer`.
- Habitant (`routes/habitant.js`, contexte public de la commune) : `GET api/publications?onglet=commune|territoire`, `GET api/agenda` (la commune), `GET api/agenda/territoire` (toutes les manifestations du territoire, avec commune d’origine et distance entre mairies, décision 0054), `GET api/accueil` (publications récentes du territoire ; plus affichées sur l’accueil depuis le 19 décembre 2026), `GET api/push/cle`, `POST api/push/abonnement` `{endpoint, keys, ma_commune, mon_territoire}`, `POST api/push/desabonnement`. La coquille affiche deux onglets distincts, « Ma commune » et celui du territoire, à son nom.
- Partage (décision 0086) : `GET actualite/:id`, page publique d’une actualité (balises Open Graph) ; 404 si elle n’est pas publiée pour cette commune. Console : « Partager sur Facebook » et « Copier le lien » sur chaque publication en ligne.
- Notifications (`lib/push.js`, Web Push VAPID : `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) : canal commune ⇒ abonnés « Ma commune » de cette commune seule ; canal territoire ⇒ abonnés « Mon territoire » des communes ciblées. 404/410 ⇒ `echec_le`, jamais de suppression ; un réabonnement remet l’abonnement en service.
- Tâches (`lib/taches.js`, lancées par `server.js`) : publication des programmées chaque minute (atomique, `app.publier_programmees`), import des agendas iCal chaque heure (`lib/ical.js`, `lib/agenda.js`), et des agendas OpenAgenda toutes les 3 heures (`lib/openagenda.js`, `OPENAGENDA_API_KEY` ; seuls les événements situés dans la commune, sans doublon d’une saisie ou d’un iCal ; décision 0066). Un événement importé n’est modifiable que par l’import (déclencheur en base) ; une source en panne ne retire rien.

### Accueil et pages obligatoires (T12, décision 0023)

- Accueil par rubriques rendu par le serveur dans la coquille (`lib/accueil.js`, `lib/pages.js`, décision 0033) : par défaut les 12 tuiles de MAT (migrations 0010, 0016 et 0017, décision 0034) et « Services du territoire » (migration 0030, décision 0057), rangés sous leur rubrique ; sinon les tuiles visibles de la commune. Chaque tuile ouvre son écran (`#ancre`).
- `GET`/`PUT /api/admin/accueil` (mairie) : `{tuiles: [{module, visible} | {libelle, url, rubrique, visible}]}`, dans l’ordre voulu ; modules connus et sans doublon, tuile externe en `https://` avec sa catégorie (liste `categories` du `GET`, « Réseaux mairie et citoyens » à défaut), 24 au plus, au moins une visible. La grille est regroupée par catégorie, les catégories dans l’ordre de leur première tuile (décision 0087). L’habitant voit le changement au rechargement.
- Pages obligatoires à l’adresse de chaque commune : `plan-du-site`, `mentions-legales`, `donnees-personnelles`, `accessibilite`, liées par le pied de page de toutes les pages. Textes dans `i18n/fr.json` ; coordonnées lues dans la fiche commune, hébergeur dans `HEBERGEUR_NOM` / `HEBERGEUR_ADRESSE` ; absent = « indisponible ».
- `tests/e2e/accueil.test.js` : axe-core sans violation, texte ≥ 12 px et cibles ≥ 24 px (seuils de MAT, décision 0045), à 375 et 1280 px.

### Signalements (T14, décision 0014)

À l’identique de MAT (décision 0044) : six catégories posées à la création de la commune, e-mail de repli à l’adresse de la mairie, écran à boutons (catégorie, photo appareil / galerie, GPS).

- Habitant (`routes/habitant.js`, sans compte) : `GET api/signalements/categories`, `POST api/signalements/photo` `{type, taille}` (envoi présigné, photo **privée**), `POST api/signalements` `{categorie, description, photo_cle?, latitude?, longitude?, contact?, endpoint?}` → `{jeton}`, `POST api/signalements/suivi` `{jeton}`. Le formulaire est dans la coquille (section `#signaler`) ; les jetons restent dans le navigateur.
- Mairie (`routes/signalements.js`) : `GET /api/admin/signalements?statut=`, `GET /api/admin/signalements/:id` (historique, notes internes comprises), `POST /api/admin/signalements/:id/evenement` `{statut?, reponse?, note_interne?}`, `GET`/`PUT /api/admin/categories-signalement` (libellé, destinataires, actif ; une catégorie se désactive, elle ne se supprime pas).
- Chaque nouveau signalement envoie un e-mail aux destinataires de sa catégorie (BF-54). Statut ou réponse ⇒ push à l’habitant ; la note interne ne sort jamais.
- **Partout sur le territoire** (T24, décision 0056) : `commune` facultatif sur les catégories, la photo et l’envoi désigne une autre commune **servie** du territoire ; `GET api/signalements/commune?lat=&lon=` donne la commune du point (geo.api.gouv.fr, par le serveur ; 503 en panne, jamais de commune devinée). Le signalement est rangé chez la commune du lieu, avec `commune_origine_id` ; le jeton vaut sur les deux adresses, le push part sur l’abonnement de l’origine.
- **Transmettre à l’intercommunalité** (T25, décision 0056) : l’intercommunalité indique une adresse (`PUT api/admin/territoire/email-signalements`) ; la mairie transmet un de ses signalements (`POST api/admin/signalements/:id/transmettre`, `message`, `reponse`, `confirmer`). E-mail d’abord (photo en pièce jointe, ni contact ni jeton), marquage ensuite : un échec ne laisse rien de « transmis ». Statut `en_cours`, réponse publique poussée à l’habitant, filtre `?statut=transmis`.

### Services intercommunaux (T26, décision 0057)

- Console de l’intercommunalité, onglet « Services » : `GET`/`POST api/admin/territoire/services`, `PUT …/services/:id`, `POST …/services/:id/statut` (`brouillon`, `publiee`, `archivee`) ; journal `service.creer`, `service.modifier`, `service.statut`. Une fiche : nom, catégorie, description, un à vingt lieux (« itinérant » sans coordonnées), téléphone, e-mail, page web en https, horaires facultatifs datés (la date ne bouge que s’ils changent), communes ciblées (aucune = toutes).
- Habitant : `GET api/services` (fonction d’entrée `app.services_territoire()` : publiée, du territoire de l’adresse, ciblant la commune), écran `#services` présent dans toutes les communes et au plan du site, 13ᵉ tuile de la grille par défaut (module `services`, migration 0030).
- MEL : une fiche publiée a son entrée de la FAQ du territoire (`faq_entree.service_id`, source `service`), réécrite et désactivée avec elle ; une politique RESTRICTIVE la masque au public des communes non ciblées.
- Tests : `tests/db/services.test.js`, `tests/e2e/services.test.js`.

### Objets trouvés (décision 0091)

- Console de la mairie, onglet « Objets trouvés » : `GET`/`POST api/admin/objets-trouves`, `PUT …/objets-trouves/:id` (`{nom, lieu, trouve_le, rendu}`) ; journal `objet.creer`, `objet.modifier`, `objet.rendre`. Pas de suppression : « rendu » se défait.
- Habitant : `GET api/objets-trouves` (objets non rendus de la commune de l’adresse), écran `#objets-trouves`, tuile par défaut (« Démarches et services ») et plan du site.
- Tests : `tests/db/objets-trouves.test.js`, `tests/e2e/objets-trouves.test.js`.

### Marchés du territoire (T27, décision 0057)

- Console de la mairie, onglet « Marchés » : `GET`/`POST api/admin/marches`, `PUT …/marches/:id`, `POST …/marches/:id/annulations` (date à venir, un jour du marché dans sa période, motif obligatoire), `DELETE …/marches/:id/annulations?date=AAAA-MM-JJ` ; journal `marche.creer`, `marche.modifier`, `marche.annuler`, `marche.retablir`. Pas de suppression : un marché se masque. Un marché : nom, lieu, coordonnées facultatives, jours de la semaine, heures de début et de fin, période (toute l’année ou du … au …).
- Habitant : `GET api/marches` (fonction d’entrée `app.marches_territoire()` : marchés affichés des communes servies du territoire de l’adresse, période non finie, commune, distance depuis la mairie — vers le lieu du marché s’il a des coordonnées, sinon vers sa mairie —, annulations à venir). Les passages des sept jours se calculent dans `lib/marches.js` en dates de calendrier de Paris (ADR-0031 de MAT). Écran `#marches` à deux onglets (« Ma commune », le territoire), regroupés en « Aujourd’hui », « Demain », « Cette semaine », puis « Pas de marché cette semaine » (le marché reste nommé) ; une date annulée reste affichée avec son motif ; filtre « Autour de nous » au rayon de l’agenda. Au plan du site dans toutes les communes ; tuile facultative (module `marches`).
- Marchés proposés par l’office de tourisme (décision 0067) : relevés dans `data/marches-modeles.json` (`lib/marches-modeles.js`), proposés à la commune homonyme du territoire au bon SIREN ; `GET api/admin/marches` rend aussi `proposes`, `POST api/admin/marches/proposes` (`{ modele }`) ajoute avec la source (migration `0045`) ; l’habitant voit « Source : … (relevé le …) » ; modifié par la mairie, le marché perd sa source.
- Tests : `tests/marches.test.js`, `tests/marches-modeles.test.js` (changements d’heure, fin de période, date annulée), `tests/db/marches.test.js`, `tests/e2e/marches.test.js`.

### FAQ de MEL partagée (T28, décision 0057)

- Mairie, onglet « MEL » : « Proposer au territoire » sur une entrée de la commune (`POST api/admin/mel/faq/:id/proposer`, commentaire facultatif, une seule proposition en attente par entrée) ; l’état (proposée, validée, refusée avec motif) s’affiche sous l’entrée, qui reste active. Validée, la mairie peut « Retirer ma réponse locale » — jamais d’office.
- Intercommunalité, onglet « MEL » : `GET api/admin/territoire/mel` (propositions avec la commune d’origine et les communes qui ont déjà leur propre réponse, entrées du territoire, candidates au partage présentes dans deux communes au moins) ; `POST …/propositions/:id/valider` (texte relu, `{commune}` pour le nom) crée une entrée du territoire (source `partage`) ; `POST …/propositions/:id/refuser` (motif obligatoire) ; `POST`/`PUT …/territoire/mel/faq` pour saisir directement (les entrées d’un service intercommunal suivent leur fiche). Journal `mel.proposer`, `mel.valider_partage`, `mel.refuser_partage`, `mel.faq_territoire`.
- Base : migration `0032_faq_partagee.sql` (`faq_proposition` : créée par la mairie, traitée par l’intercommunalité) ; politique RESTRICTIVE `pas_intercommunalite` : l’intercommunalité ne lit ni n’écrit aucune ligne de `mel_question`, même en intervenant dans une commune. Rapprochement des questions par mots porteurs (`lib/faq-partage.js`, moteur de MEL).
- Tests : `tests/faq-partage.test.js`, `tests/db/faq-partage.test.js`, `tests/e2e/faq-partage.test.js`.

### Carburants (T29, décision 0058)

- Tâche horaire (`lib/carburants.js`, lancée par `lib/taches.js`, une première fois 30 s après le démarrage) : flux public « prix des carburants en France — flux instantané v2 » (`data.economie.gouv.fr`, export JSON par `code_departement`), pour les seuls départements des communes servies (`app.carburants_a_lire()`, rien à relire moins de 50 min après une lecture réussie) ; écriture tout ou rien par `app.carburants_importer()` (verrou de transaction). Le flux n’a **aucune enseigne** : elle est lue **une fois par jour** dans OpenStreetMap (`tacheEnseignes`, service Overpass d’OpenStreetMap France par défaut — `overpass-api.de` coupe les connexions des centres de données —, `OVERPASS_URL`, à la suite des prix) par l’identifiant officiel (`ref:FR:prix-carburants`) et la marque (`brand`) ; jamais par une adresse ni un nom. Deux marques pour un identifiant, ou un nom sans marque : aucune enseigne. Écriture tout ou rien (`app.carburants_enseignes()`), panne ⇒ enseignes gardées, échec affiché dans la console du territoire (sans alerte : aucun prix n’est faux). Migration `0040_carburants_enseignes.sql`. Chaque carburant garde **sa** date ; un prix sans date n’est pas écrit. Flux en panne ou mal formé : derniers prix gardés, `carburant_flux` note l’échec, et au-delà de 3 h sans lecture réussie une alerte part au super-admin (une par jour, `carburants:AAAA-MM-JJ`).
- Habitant : `GET api/carburants` (stations dans le rayon de la mairie — le rayon de l’agenda, un seul réglage —, par distance ; une station sans position n’est gardée que si son code postal est celui de la commune) ; `POST api/carburants/autour` `{latitude, longitude}` arrondies à deux décimales, dans le corps et non l’adresse, **jamais enregistrées ni journalisées** (test : aucune table ne contient la position). Écran `#carburants` (`public/carburants.js` pour les règles) : nom = celui saisi par l’intercommunalité, sinon « Enseigne — ville » (OpenStreetMap, attribution ODbL affichée), sinon « Station — adresse, ville » ; carburant choisi (gazole, SP95-E10, SP95, SP98, E85, GPL) gardé sur le téléphone, tri par relevé le plus récent d’abord (comme MAT), puis « Moins cher » / « Plus proche », relevé de la veille ou plus ancien grisé, distance « à vol d’oiseau » en km à une décimale, relevé le plus récent seul et son âge en jours de calendrier de Paris en toutes lettres, carburant écarté nommé, stations sans position rangées à part ; bouton « Voir la carte » (Leaflet, Plan IGN, une étiquette de prix par station, point de départ en bleu) ; rayon par défaut 15 km ; « Autour de moi » refusé ou en panne ⇒ retour à la mairie, annoncé ; hors ligne, derniers prix gardés sur le téléphone, âge recalculé. Au plan du site ; tuile facultative (module `carburants`).
- Intercommunalité, onglet « Carburants » : `GET api/admin/territoire/carburants` (état du flux, noms saisis avec l’adresse de la source), `GET …/stations/:station` (ce que dit la source d’un identifiant), `PUT`/`DELETE …/stations/:station` (nom, 80 caractères au plus) ; journal `carburant.nommer`, `carburant.retirer_nom`. Une mairie ne nomme ni ne lit les noms (RLS). Le rayon se règle dans la console de la mairie : « Rayon autour de la mairie : agenda et carburants ».
- Base : migration `0033_carburants.sql` (`carburant_station`, `carburant_prix`, `carburant_flux` : données publiques de la plateforme, écrites par les seules fonctions de la tâche ; `carburant_nom` : par territoire).
- Tests : `tests/carburants.test.js` (enregistrements sans enseigne, enseignes OpenStreetMap par identifiant — fixture `tests/fixtures/overpass-enseignes.js`, `overpass-api.de` injoignable en développement —, dates par carburant, fuseau, panne, deux dates dans une station, relevé d’hier 23 h 30, changements d’heure), `tests/db/carburants.test.js`, `tests/e2e/carburants.test.js`. ⚠️ L’hôte du flux n’est pas joignable depuis l’environnement de développement : la forme des enregistrements (`tests/fixtures/carburants-flux.js`) suit la documentation du jeu de données et se vérifie à la première lecture en recette.

### Événements — sorties autour de nous (décision 0072)

- Intercommunalité, onglet « Événements » : `GET api/admin/territoire/sorties` (agendas suivis et bilan de leur dernière lecture : lus, gardés, trop loin, sans lieu, doublons ; agendas proposés du département, `data/sorties-modeles.json`), `POST …/sorties/agendas` (`{modele}` ou `{agenda, nom}`, adresse openagenda.com ou identifiant), `DELETE …/sorties/agendas/:agenda`, `POST …/sorties/lire` (lecture immédiate). Journal `sorties.ajouter_agenda`, `sorties.retirer_agenda`. Une mairie n’y a pas accès (RLS).
- Tâche horaire (`lib/sorties.js`, `tacheSorties`) : chaque agenda relu au plus toutes les 3 heures (`OPENAGENDA_API_KEY`), événements avec coordonnées seulement, gardés dans le rayon d’au moins une commune servie (`app.sorties_importer`) ; panne ⇒ rien retiré, échec noté.
- Habitant : `GET api/sorties` (rayon de la mairie : agenda du territoire + agendas suivis, dédoublonnés, triés par date ; agendas et pannes ; doublons écartés). Écran `#sorties`, au plan du site dans toutes les communes ; tuile par défaut « Événements — Autour de nous » (module `sorties`, rubrique des « Marchés », migration `0064`).
- Base : migration `0052_sorties.sql`. Tests : `tests/sorties.test.js`, `tests/db/sorties.test.js`, `tests/e2e/sorties.test.js`.

### Météo, alertes, eau (T15, décision 0024)

Fenêtre météo de MAT : `GET /api/meteo` (prévision, vigilance, air, pollens), rendue par `public/meteo-mat.js` ; prévision en cache 30 min, repli daté jusqu’à 6 h sur une panne d’Open-Meteo (décision 0043).

- `GET api/environnement` (habitant, adresse de la commune) : `{meteo, vigilance, crues, risques, eau, cours_eau, nappe}`, chacun `{etat: ok|indisponible|non_configuree|masquee, lu_le?, donnees?}`. Affiché dans la section `#meteo` : carte « 💧 Eau » de MAT et « Risques connus » sous la fenêtre météo (décision 0069).
- Cours d’eau et nappe (`lib/eau-stations.js`, Hub’Eau, `HUBEAU_API_URL`) : la station la plus proche de la mairie avec des relevés récents, ou celle de la mairie (`commune_preference.station_hydro` / `station_nappe`, migration `0049` ; `'aucune'` masque la ligne). Console : `GET api/admin/stations-eau` (stations proches, choix automatique du moment), `PUT api/admin/preferences` `{station_hydro, station_nappe}`. Tests : `tests/eau-stations.test.js`, `tests/db/stations-eau.test.js`.
- Sources (`lib/environnement.js`) : Open-Meteo et VigiEau au point de la mairie, Géorisques par code INSEE, vigilance Météo-France par département (`METEOFRANCE_VIGILANCE_URL`, `METEOFRANCE_API_TOKEN`), crues tirées de cette vigilance. Cache en mémoire par commune.
- Tests sans réseau : `tests/fixtures/environnement.js` (formats réels), `tests/environnement.test.js`, `tests/db/environnement.test.js`, `tests/e2e/meteo.test.js`. Les autres E2E injectent `sourcesEnvHorsLigne`.

### Bus et trains (T30, décision 0062)

- Tâche horaire (`lib/transports.js`, lancée par `lib/taches.js`, une première fois 90 s après le démarrage) : archives GTFS des sources de `transport_source` (Rémi, SNCF), lues par `lib/gtfs.js` sans dépendance, pour les seules sources utiles aux communes servies (`app.transports_a_lire()`, rien à relire moins de 20 h après une lecture réussie) ; arrêts à 12 km d’une mairie et 14 jours de départs, écrits tout ou rien par `app.transports_importer()`. Panne ou horaires périmés : derniers horaires gardés, alerte au super-admin au-delà de 2 jours (`transports:<source>:AAAA-MM-JJ`).
- Habitant : `GET api/transports` (arrêts affichés, 7 jours de départs, sources et date de lecture). Écran `#transports` (`public/transports.js` pour les règles) : prochains départs par arrêt et par direction, planning sur 7 jours, transport à la demande en lien ; bandeau « Bus » à côté du bandeau carburant sur l’accueil ; hors ligne, derniers horaires gardés sur le téléphone. Tuile facultative (module `transports`).
- « Autour de moi » : `POST api/transports/autour` `{latitude, longitude}` arrondies à deux décimales, **jamais enregistrées** (test : aucune table ne contient la position) ; arrêts de car à 3 km du point arrondi, avec leurs coordonnées, puis le navigateur recalcule la distance avec la position exacte (qui ne quitte pas le téléphone) et ne garde que ceux à 2 km ; les deux gares les mieux desservies à 10 km ; le choix de la mairie ne vaut qu’autour de la mairie ; seuls les arrêts déjà lus (12 km autour des mairies servies) ; refus ou panne ⇒ retour à la mairie, annoncé (migration `0048`).
- « Voir la carte » (écran `#transports`) : un repère par arrêt affiché (lignes et distance dans la bulle) et le point de la mairie ou de la position arrondie, via `dessinerCarteStations` (`public/carte-signalements.js`) ; `api/transports` joint toujours les coordonnées des arrêts et le `centre` (migration `0062`).
- Mairie, onglet « Bus et trains » : `GET api/admin/transports`, `PUT api/admin/transports/arret` `{source, id, affiche: true|false|null}` (`null` = revenir à l’automatique) ; journal `transports.arret`.
- Base : migration `0037_transports.sql` (`transport_source`, `transport_arret`, `transport_depart` : données publiques, écrites par les seules fonctions de la tâche ; `transport_choix` : par commune).
- Tests : `tests/transports.test.js` (ZIP, calendrier, après minuit, destination, périmé), `tests/db/transports.test.js`, `tests/e2e/transports.test.js` (archives fabriquées : `tests/fixtures/gtfs.js`).

### Info trafic (décision 0063)

- Tâche lancée chaque minute (`lib/transports-rt.js`) : chaque flux GTFS-RT de `transport_flux` (SNCF : retards, alertes) relu toutes les deux minutes (`app.transports_flux_a_lire()`), lu sans dépendance par `lib/gtfs-rt.js`, rapproché des départs d’aujourd’hui et demain (`app.transports_flux_passages()`), écrit tout ou rien (`app.transports_flux_importer()`). Panne ou flux figé (> 30 min) : notée ; au-delà d’une heure, alerte au super-admin (`transports-rt:<flux>:AAAA-MM-JJ`).
- Habitant : `GET api/transports` porte `retard_min` / `etat` (`supprime`, `saute`) sur les départs concernés et `trafic: { flux, alertes }` ; rien d’un flux non relu depuis 15 minutes.
- Ajouter un réseau (Rémi…) : `node scripts/tester-flux-rt.js <flux> <archive GTFS>` (lecture, fraîcheur, taux de rapprochement), puis une ligne `INSERT INTO transport_flux …`.
- Base : migration `0042_transports_temps_reel.sql` (`transport_flux`, `transport_rt`, `transport_alerte` ; trajet, jour de service, quai, ligne et rang sur `transport_depart`).
- Tests : `tests/transports-rt.test.js` (protobuf, propagation, suppressions, alertes, figé), `tests/db/transports.test.js`, `tests/e2e/transports.test.js` (flux fabriqués : `tests/fixtures/gtfs-rt.js`).

### Entreprises et associations (T31, décision 0068)

- Tâche horaire (`lib/annuaire.js`, lancée par `lib/taches.js`) : dix communes par genre et par tour (un premier tour 2 min 30 après le démarrage), relues chaque semaine, retentées le lendemain après un échec (`app.annuaires_a_lire()`). Publication **sans relecture**.
- Associations (`lib/annuaire-site.js`) : page « associations » du site de la commune, cherchée depuis le site internet de la fiche mairie (relevé dans l’Annuaire de l’administration, ou saisi) ou saisie par la mairie ; lecture par le scanner de `lib/scan-site.js` (mêmes garde-fous SSRF, 15 pages au plus, liens « associations » d’abord). Mot pour mot, sans IA : listes, tableaux ou intertitres ; contacts pris dans le bloc de l’association seulement. Les bandeaux de consentement (cookies) et fenêtres (`role="dialog"`, `aria-modal`, classes `cookie`, `consent`, `didomi`, `tarteaucitron`, `axeptio`…) sont retirés avant lecture (`retirerHorsContenu`), et leurs libellés (« Gérer les options », « Tout accepter »…) ne sont jamais des noms. **Listes en cartes** (`cartes`, JetEngine/Elementor, boucles WordPress, vues Drupal) : une fiche par carte, champs lus un par un — nom, adresse (code postal, ou numéro + voie), contacts ; le responsable (« Mme … », « Prénom NOM ») n’est jamais repris ; une page en cartes n’est lue que par ses cartes (coordonnées de la mairie, « À voir aussi » écartées). **Liste en plusieurs pages** : les pages suivantes de la même liste sont lues de proche en proche (`liensPagination` : `/page/N/`, `?page=`, `?paged=`, `?start=`…, libellés « 2 », « B », « Suivant », `rel="next"` ; 20 pages au plus), associations fusionnées sans doublon ; une page de la suite injoignable = panne (rien retiré).
- Entreprises (`lib/annuaire-sirene.js`) : API Recherche d’entreprises (Sirene), établissements actifs et diffusibles **situés dans la commune**, codes NAF retenus (commerce, artisanat, restauration, santé…), nom = enseigne ou nom commercial ; entrepreneur individuel sans enseigne écarté (ce serait le nom d’une personne).
- Garde-fous : site injoignable (aucune page lue) = panne ; page lue sans association = échec, jamais « 0 » ; liste réduite de plus de moitié (4 fiches au moins avant) refusée, « anomalie » ; dans les trois cas la liste précédente reste et, si elle existait, une alerte part au super-admin (une par jour, `annuaire:<genre>:<commune>:AAAA-MM-JJ`).
- Habitant : `GET api/annuaire/associations|entreprises` (fiches non masquées, date de lecture, page source pour les associations). Écrans `#associations` et `#entreprises` (entreprises groupées par **secteur**, un volet replié par secteur avec pictogramme et nombre de fiches — une recherche ouvre les secteurs où elle trouve — — `secteur()` de `lib/annuaire-sirene.js`, déduit de l’activité donc du code NAF, « Autres activités » en dernier — l’activité fine affichée sur chaque fiche ; associations non classées ; champ de recherche au-delà de 10 fiches).
- Mairie, onglet « Annuaire » : `GET api/admin/annuaire`, `PUT …/page` `{associations_page}` (https ou `null` ; changée ou effacée, elle **retire les associations lues sur l’ancienne page** et remet la lecture à zéro — `oublierAssociationsLues`, sans quoi le garde-fou de chute refuserait la bonne page ; déclarations et masques gardés ; réponse `{associations_page, retirees}`), `POST …/lire` `{genre}` (5 par heure), `POST …/effacer` (retire les associations lues sur le site — déclarations et masques gardés — et remet la lecture à zéro ; bouton « Effacer les associations lues »), `POST …/masquer` `{genre, cle, motif}` (motif obligatoire, survit aux lectures suivantes), `POST …/afficher`. Journal `annuaire.*`. Une mairie n’écrit jamais une fiche (RLS).
- Intéressés (décision 0068, révision) : `POST api/annuaire/demande` `{genre, action: completer|retirer|declarer, cle, identifiant (SIRET ou n° RNA), email, description?, telephone?, email_public?, site?, nom?, activite?}` → `{demande, envoye_a (masquée), adresse_connue}` ; `POST api/annuaire/confirmer` `{demande, code}`. Le code part à l’adresse vérifiée de la fiche, sinon à celle qu’elle porte, sinon à celle saisie ; retrait = masque levé par « Afficher à nouveau ». Récapitulatif quotidien aux admins de la commune (`lib/annuaire-interesses.js`, tâche horaire, à partir de 7 h).
- MEL lit la même table (`app.annuaire`) : la liste entière si la question porte sur les associations ou les entreprises, sinon les seules fiches qui partagent un mot avec la question.
- Base : migration `0046_annuaire.sql` (`annuaire_fiche` : écrite par la tâche ; `annuaire_masque` : par la mairie ; `commune_fiche.site_internet`) ; migration `0047_annuaire_interesses.sql` (`annuaire_complement`, `annuaire_demande`, `annuaire_evenement` : écrits par les fonctions d’entrée seules).
- Tests : `tests/annuaire.test.js` (extraction, Sirene — fixture `tests/fixtures/annuaire.js`), `tests/db/annuaire.test.js`, `tests/db/annuaire-interesses.test.js`, `tests/e2e/annuaire.test.js`. ⚠️ `recherche-entreprises.api.gouv.fr` n’est pas joignable depuis l’environnement de développement : la forme des réponses suit le code source officiel de l’API et se vérifie à la première lecture en recette, comme la lecture des sites des communes réelles.

### Conseil municipal (T32, décision 0070)

- Console de la mairie, onglet « Conseil municipal » : `GET api/admin/conseil` (élus, commissions, rôles, élus du RNE à ajouter), `POST …/conseil/rne/lire` (relit le RNE depuis l’onglet : `{etat: ok|vide|indisponible|non_configuree, detail}`, la liste lue devient la proposition, rien n’est ajouté au conseil), `POST …/conseil/rne`, `POST …/conseil/elus`, `PUT`/`DELETE …/conseil/elus/:id`, `POST …/conseil/commissions`, `PUT`/`DELETE …/conseil/commissions/:id` ; journal `conseil.*`. Photo (usage `conseil`) : portrait + vignette carrée 360 px (`vignetteDepuis`), refusée par la base sans `photo_accord` ; retirée, elle est effacée du stockage.
- Habitant : `GET api/conseil` (élus ordonnés, commissions par rôle ; ni accord ni source exposés). Écran `#conseil` (grille, fiche `#fiche-elu`), raccourci dans Ma mairie, plan du site ; aucune tuile proposée (décision 0087).
- Base : migration `0050_conseil_municipal.sql` (`conseil_elu`, `conseil_commission`, `conseil_membre`).
- Tests : `tests/conseil.test.js`, `tests/db/conseil.test.js`, `tests/e2e/conseil.test.js`.

### « Autour de moi » partout et invitation hors du territoire (T33, décisions 0075, 0088)

- L’adresse garde l’identité de la commune ; la position ne choisit que le service. `POST api/{marches,services,sorties,dechetteries}/autour` `{latitude, longitude}`, arrondies à deux décimales, **jamais enregistrées** (test : aucune table ne contient la position) : mêmes réponses que les `GET`, distances mesurées depuis le point (`autour: 'moi'`), rayon de la mairie inchangé. Limite commune : 120 par heure, par adresse IP et par commune.
- Navigateur (`public/coquille.js`) : `positionDeLaVisite()` garde la position **en mémoire de la page** (10 min, ni `localStorage` ni cookie), réutilisée par tous les écrans « Autour de moi » (carburants et bus compris) ; `ouChercher()` pose « Autour de la mairie » / « Autour de moi » sous « Où chercher ». Marchés : troisième filtre « Autour de moi (N km) » dans l’onglet du territoire.
- Hors du territoire (décision 0088) : `POST api/autour` → commune du point par `geo.api.gouv.fr` (`trouverCommune`, comme T24) ; `{commune: {nom, territoire, invitation?: {page, depuis}}}`, `{commune: null}` hors de toute commune, 503 en panne. `suivreHors()` ouvre la fenêtre `#hors-territoire` (« Parlez-en à votre mairie ») depuis les six écrans « Autour de moi », une fois par visite (`sessionStorage`, sans la commune) ; aucun e-mail ; rien dans le territoire, rien à l’accueil (décision 0080).
- Base : migration `0054_autour_de_moi.sql` (`app.marches_territoire`, `app.services_territoire`, `app.agenda_territoire`, `app.sorties_autour` prennent un point facultatif).
- Tests : `tests/db/autour.test.js`, `tests/e2e/autour.test.js` (commune du point simulée ; les autres E2E qui demandent une position passent `trouverCommune`, jamais `geo.api.gouv.fr`).

### Déchetteries (T16, décision 0025)

- Comcom (`routes/dechetteries.js`, admin du territoire) : `GET`/`POST /api/admin/territoire/dechetteries`, `PUT …/:id` `{nom, adresse, latitude, longitude, horaires_ete, horaires_hiver, bascule_ete, bascule_hiver, dechets_acceptes, actif}` (horaires `[{jour 1–7, ouverture, fermeture}]`, bascules `MM-JJ`), `PUT …/:id/fermetures` `{fermetures: [{du, au, motif}]}`.
- Import (décision 0038) : `POST /api/admin/territoire/dechetteries/importer` `{adresse}` — adresse du widget Publidata « Mes déchets » de l’intercommunalité (`…/collectes/<numéro>/…`). Lit l’API publique `api.publidata.io`, convertit les horaires `opening_hours` en été / hiver, crée ou met à jour par nom (fermetures et état actif conservés), renvoie `{crees, mis_a_jour, refuses, avertissements}` : jours fériés et aménagements datés à venir ne sont pas importés, ils sont nommés. Console : onglet Déchetteries (import, création, modification, fermetures).
- Habitant : `GET api/dechetteries` — sites actifs, le plus proche de la mairie d’abord, avec `etat` (`ouverte`, saison, plages du jour, fermeture exceptionnelle) calculé à l’heure de Paris (`lib/dechetteries.js`), et `defaut` : la déchetterie choisie par la mairie. Écran `#dechets` (décision 0055) : carte « Ma déchetterie » (choix de l’habitant, `tav_dechetterie`) avec horaires été / hiver, autres sites repliés.
- Déchetterie par défaut (décision 0047) : `GET`/`PUT /api/admin/preferences` `{dechetterie_defaut}` (id ou `null` = la plus proche), console onglet Mairie.

### Urbanisme (T17, décisions 0013 et 0026)

- Habitant : `GET api/urbanisme?latitude=&longitude=` (point facultatif, la mairie par défaut) → zone du Géoportail (`ok`, `hors_commune`, `aucune`, `indisponible`), document officiel, contact de la mairie, règles de la zone si saisies ; commune au RNU ⇒ `sans_plu: true`. Section `#urbanisme` de l’accueil.
- Super-admin : `POST /api/admin/plateforme/plu` `{commune_id, zone, regles: [{titre, texte}], document_url, approuve_le}` ; `GET /api/admin/plateforme/plu?commune=` (version en vigueur de chaque zone, nombre de versions) ; `GET /api/admin/plateforme/communes`. Personne d’autre n’écrit dans `plu_regle` (RLS). Écran : onglet « Règles du PLU » de la console de la plateforme (décision 0050).
- « Mon village en 3D » (décision 0049, carte de MAT) : montée à la première ouverture de l’écran Urbanisme (`public/carte3d.js`, `carte3d.css`, MapLibre auto-hébergé dans `public/vendor/maplibre/`). `GET api/carte3d` → `{nom, insee, latitude, longitude, document, territoire, communes: [{nom, latitude, longitude}]}` (toutes les communes du territoire, par `app.communes_du_territoire_carte()`) ; `GET api/plu/regles` → `{zones: {code: {regles, document_url}}}` (dernière version approuvée par zone). Sources appelées par le navigateur : `apicarto.ign.fr`, `data.geopf.fr`, `overpass-api.de` (en dev, seul `data.geopf.fr` passe le proxy).

### MEL (T18, décisions 0008 et 0027)

- Habitant : `POST api/mel` `{question}` → `{reponse, origine, a_verifier}` ; `origine` : `faq`, `arbre`, `cache`, `ia`, `aucune` ou `refus` (injection). `GET api/mel/arbre`. Section `#mel` de l’accueil, avec l’avertissement « aucune donnée personnelle ».
- Mairie (`admin_commune`) : `GET /api/admin/mel/questions` (sans réponse, IA à vérifier, arbre, puis le reste), `POST /api/admin/mel/questions/:id/valider`, `…/corriger` `{reponse, question?}` (crée l’entrée de FAQ de la commune), `…/supprimer` (efface le texte de l’habitant), `GET /api/admin/mel/faq`, `GET`/`PUT /api/admin/mel/arbre` `{arbre: {noeuds: [{titre, reponse | enfants}]}}`.
- Super-admin : `GET /api/admin/plateforme/mel/consommation` (coût par mois, budget, `ia_configuree`) ; écran « Budget de l’IA » de l’onglet Supervision. Droit de lecture accordé en migration 0025 (la route répondait 500 depuis l’origine).
- Mistral : `MISTRAL_API_KEY`, `MISTRAL_MODEL`, `MISTRAL_BUDGET_MENSUEL_EUR`, `MISTRAL_PRIX_ENTREE_EUR`, `MISTRAL_PRIX_SORTIE_EUR` ; un seul manquant ⇒ pas d’IA. Tests sans réseau : IA simulée (`tests/db/mel.test.js`).
- Tâche horaire : purge des questions de plus de 30 jours ; à partir de 7 h (Paris), mail de correction des questions de la veille aux admins de la commune.
- Tronc commun (décision 0060) : règles nationales en FAQ de la plateforme (migrations `0012` et `0035`) ; règles d’un département ou d’une intercommunalité en **modèles** (`data/mel-modeles.json`, `lib/mel-modeles.js`), proposés à l’intercommunalité selon son SIREN ou le département de ses communes : `GET /api/admin/territoire/mel` → `modeles[{id, question, reponse, origine, ajoute}]`, `POST /api/admin/territoire/mel/modeles/:modele` (201 ; 409 déjà ajouté ; 400 hors de son territoire). Tests : `tests/mel-modeles.test.js`, `tests/db/mel-tronc-commun.test.js`.
- Catégories (décision 0065) : `GET api/mel/categories` → `{categories: [{id, libelle, icone, questions: [{id, question, icone, reponse}]}]}` (catégories non vides, réponse = celle que MEL donnerait). `faq_entree.categorie` (liste fermée de `lib/mel-categories.js`, migration `0043`) se règle dans les formulaires de FAQ (`categorie` dans `POST`/`PUT …/mel/faq` ; absente d’un `PUT` = inchangée). Tests : `tests/mel-categories.test.js`, `tests/db/mel-categories.test.js`, `tests/e2e/mel.test.js`.

### Formulaire d’arrivée (T20, décision 0030)

- Mairie (`admin_commune`) : `GET /api/admin/arrivee` (étapes, ce qui manque, prochaine étape, calendrier), `POST /api/admin/arrivee/valider` `{etape}` (409 si la condition d’une étape obligatoire manque), `PUT /api/admin/arrivee/lancement` `{date: "AAAA-MM-JJ" | null}`, `GET`/`PUT /api/admin/arrivee/faq` `{entrees: [{question, reponse}]}` (10 au plus), `POST /api/admin/arrivee/terminer` (commune « active »), `GET /api/admin/arrivee/kit` (adresse, QR code SVG, affiche HTML, article).
- Territoire : `GET /api/admin/territoire/communes/:id/arrivee` (lecture).
- Étapes obligatoires : identité, adresse, 2 admins, fiche sans champ « à vérifier », catégories de signalement toutes reçues par quelqu’un (un destinataire, ou la mairie à défaut). Console : section « Arrivée de la commune » de `/admin`.

### L’essentiel de l’accueil, repris de MAT (décision 0031)

- Bloc « L’essentiel » sous le titre : cartes Mairie (ouverte / fermée, horaires de la fiche), Météo (température, ciel, vigilance), Déchets (déchetterie la plus proche), Prochaine manifestation (agenda) ; chacune mène à sa section. Source muette : « Indisponible ».
- Boutons « Urgences » (panneau de MAT : urgences en tuiles, santé, lignes d’aide, mairie, services publics — décision 0046) et « Personnalisation » reprise de MAT (taille, contraste élevé, daltonien, boutons plus grands, interligne, lecture vocale, thème commune / bleu / sombre, masquer l’en-tête ou les encarts, animations), réglages gardés sur l’appareil (`tav_personnalisation`, décision 0035).
- Guide « Je viens d’emménager » (`data/guide-arrivee.json`, décision 0035) : démarches nationales cochables, gardées sur l’appareil (`tav_guide_arrivee`) ; coordonnées de la mairie lues dans sa fiche.
- Ciel décoratif qui suit la météo réelle, le lever et le coucher du soleil (Open-Meteo), les fêtes nationales et les événements du jour de l’agenda ; rien d’animé sous « réduire les animations ».
- Logique dans `public/essentiel.js` (`tests/essentiel.test.js`) ; rendu mesuré par `tests/e2e/essentiel.test.js`.

### Version bureau (T23, décision 0029)

- Au-delà de 1024 px, même coquille, la mise en page de MAT (décision 0074) : bandeau « Bienvenue à … » sur la photo choisie par la mairie (console → Apparence ; sans photo, la couleur de la commune), barre des rubriques, trois colonnes de cartes, bandeau « Sorties locales ». L’entête et les tuiles du téléphone sont masqués.
- Sections « Agenda » (`GET api/agenda`) et « Ma mairie » (fiche : adresse, téléphone, e-mail, horaires ; « indisponible » sinon) sur l’accueil, aux deux largeurs.
- `tests/e2e/bureau.test.js` : mêmes écrans à 375 et 1280 px, axe, texte ≥ 12 px, cibles ≥ 24 px, repères, écart de hauteur des trois colonnes ≤ 25 % (bas de la dernière carte) ; cartes remplies par les données de la commune, « indisponible » sinon ; chaque écran mesuré.

### Supervision (T19, décision 0028)

- Chaque espace admin porte « Signaler une anomalie » (bug ou demande d’amélioration, page préremplie, capture facultative depuis un espace communal) : `POST /api/admin/anomalies` `{type, page, description, capture_cle?}` → enregistrée, e-mail aux super-admins.
- Super-admin : `GET /api/admin/plateforme/anomalies`, `GET /api/admin/plateforme/supervision` (contenu du mail quotidien).
- Tâches : mail quotidien à partir de 7 h (Paris) ; toutes les 5 min, alertes (10 erreurs en 5 min, Mistral 80 %, base 90 %, base injoignable), une seule fois par clé (`alerte_envoyee`).
- Alertes météo (décision 0093, `lib/vigilance-push.js`) : toutes les 5 minutes, la vigilance de chaque département suivi (flux gardé 15 minutes) est envoyée aux abonnés dont le niveau choisi est atteint, une fois par alerte.
- Mesures techniques (décision 0092, `lib/mesures.js`) : fichiers par commune, plus grosses tables, mémoire de l’instance, dernière sauvegarde vérifiée (`scripts/noter-sauvegarde.js`, fin du passage de nuit), un relevé par jour de la base et des fichiers (`releve_technique`).
- Variables : `SUPERVISION_BASE_LIMITE_MO`, `SUPERVISION_EMAIL`, `SUPERVISION_DEPOT`, `GITHUB_TOKEN` ; vides ⇒ « non configuré ».

### Console à onglets (décision 0036)

- `/admin` : onglets selon le rôle (`public/gestion.js`). Commune, en deux groupes (décision 0089) : « Au quotidien » (Vue générale, Actualités, Signalements, Idées, Objets trouvés, MEL) et « Paramétrage et aide » (Conseil municipal, Marchés, Annuaire, Bus et trains, Fiche mairie, Apparence, Notifications (décision 0090), Mise en service, Anomalie). Intercommunalité : Communes, Actualités du territoire, Déchetteries, Anomalie. Plateforme (super-admin, `PLATFORM_ADMIN_HOST`) : Anomalies reçues, Supervision (budget de l’IA, le mail quotidien à la demande), Territoires (import par SIREN, adresses provisoires `POST /api/admin/plateforme/territoires/adresses` `{territoire_id}`, invitation de l’admin du territoire `POST /api/admin/plateforme/territoires/admins` `{territoire_id, email, nom}`), Consoles des mairies (état de mise en place `GET /api/admin/plateforme/mairies`, entrée sans e-mail `POST /api/admin/plateforme/mairies/console` `{commune_id}` → lien de connexion de 15 min, décision 0071), Règles du PLU — pas d’onglet « Anomalie » (c’est lui qui les reçoit). L’intercommunalité consulte la fiche de chaque commune (« Voir la fiche », lecture seule). Aucun « ton sur ton » : `tests/e2e/ton-sur-ton.test.js` mesure chaque écran et chaque onglet (décision 0050).
- `PUT /api/admin/fiche` `{adresse_mairie?, telephone?, email?, horaires?}` : saisie de la mairie (état « saisie », jamais écrasée par le préremplissage) ; `GET /api/admin/preferences`.
- `GET /api/admin/territoire/publications`, `POST /api/admin/territoire/publications/:id/archiver`.

### Idées, vue générale, carte des signalements (décision 0040)

- Habitant : `GET /api/idees`, `POST /api/idees` `{texte, categorie}` (201), `POST /api/idees/:id/vote` ; `GET /api/signalements/carte` (position, catégorie, statut, date) ; `POST /api/stats` `{cle: "visite" | "ecran:<id>"}` (204).
- Admin commune : `GET /api/admin/tableau` (vue générale), `GET /api/admin/idees`, `PUT /api/admin/idees/:id` `{statut, commentaire, masquee}` ; catégories de signalement dans l’onglet Signalements (`PUT /api/admin/categories-signalement`).
- Leaflet 1.9.4 auto-hébergé (`public/vendor/leaflet`), fond Plan IGN.

### Photos, vidéo, logo, liens externes (décision 0041)

- `POST /api/admin/publications` accepte `photos` (≤ 10 images publiques), `video` (média MP4, usage `video`, 50 Mo) et `video_accessible: true` (obligatoire avec une vidéo).
- L’intercommunalité a les mêmes médias : `POST /api/admin/territoire/fichiers/envoi` et `…/confirmer` (usages `publication` et `video` seulement, clés `t/{siren}/territoire/…`, média sans commune), puis `photos`, `video`, `video_accessible` dans `POST /api/admin/territoire/publications` — médias publics de l’intercommunalité seulement, jamais ceux d’une commune (migration 0053).
- `PUT /api/admin/accueil` : un lien externe porte `icone` (liste `icones_liens` de `GET /api/admin/accueil`) ou `image_media` (image publique de la commune). La console n’ajoute que des liens externes (décision 0087). Les tuiles par défaut sont toujours dans la grille (masquables) : `GET` les montre même absentes, `PUT` remet les manquantes, 24 tuiles au plus (décision 0041, migration 0038).
- Logo : envoyé en usage `identite`, enregistré par `PUT /api/admin/identite` (`logo_media`).

### FAQ saisie et lecture du site (décision 0042)

- `POST /api/admin/mel/faq`, `PUT /api/admin/mel/faq/:id` : FAQ de la commune (source `saisie`), désactivable.
- `POST /api/admin/mel/scanner` `{url}` : lit le site de la commune (15 pages, même hôte, https, adresses privées refusées, 5 lectures par heure) et renvoie des propositions mot pour mot à relire ; rien n’est enregistré.
- L’onglet « Arrivée » s’appelle « Mise en service » et dit ce qui se passe s’il n’est pas terminé.

### Territoire côté habitant (décision 0037)

- `GET /api/territoire/communes` : communes servies du territoire de l’adresse, avec leur adresse (écran « Changer de commune »).
- `GET /api/publications?onglet=suivies&communes=<id,…>` : actualités des communes suivies (même territoire, servies).
- `POST /api/push/abonnement` accepte `communes_suivies` (≤ 30, filtrées par la base).

### Déploiement et recette (T21, décision 0032)

- Image unique (`Dockerfile`, entrée `scripts/demarrer.js`) ; `MIGRER_AU_DEMARRAGE=1` : rôle `tav_app`, migrations, environnement, super-admin (`db/preparer.js`).
- Recette : la base refuse tout territoire ou commune non fictif ; amorçage par `RECETTE_SIREN`, `RECETTE_COMMUNES`, `RECETTE_ADMIN_TERRITOIRE` (`lib/recette.js`) ; e-mails au journal sans SMTP.
- `render.yaml` (recette), `deploy/docker-compose.yml` (local) ; procédure : `docs/deploiement.md`.
- Sauvegarde (décision 0059) : `scripts/sauvegarder.js` (contexte super-admin + comptes réels dans la même image), `scripts/comparer-restauration.js`, `scripts/verifier-restauration.sql` ; recette copiée, restaurée et vérifiée chaque nuit (`sauvegarde-recette.yml`, secrets `RECETTE_DATABASE_URL` et `SAUVEGARDE_PHRASE`). Restauration réelle à la demande (décision 0064) : `scripts/restaurer.js` (une transaction, base vide ou non) et workflow `restauration-recette.yml` (saisie `RESTAURER`, copie de sécurité d’abord). ⛔ `pg_dump` seul échoue (RLS forcée), `--enable-row-security` sans contexte copie des tables vides.
- Jeu de démonstration de la recette : `scripts/donnees-demo.js` (actualités, manifestations, signalements, idées, objets trouvés de **toutes** les communes ouvertes, publications de l’intercommunalité ; trois communes ont un jeu à elles, les autres un tirage stable dans le fonds commun), lancé par le workflow `donnees-demo-recette.yml` (Actions → Run workflow, `ajouter` ou `retirer`). Refuse toute base autre que la recette ; rejouable (identifiants déterministes) ; `retirer` ne supprime que ses lignes.

### Contrôle d’apostrophe

`scripts/check-apostrophe.js` refuse l’apostrophe droite (et `&#39;`, `&apos;`) dans les libellés :

- `i18n/**/*.json` : toutes les valeurs de type chaîne (pas les clés) ;
- `gabarits/**/*.html` : le texte et les attributs lus (`alt`, `title`, `aria-*`, `placeholder`, `content`, `label`), hors scripts, styles et commentaires.

### Contrôle de `.env.example`

`scripts/check-env.js` exige que `.env.example` liste toutes les variables du tableau de `docs/architecture.md` §4 et toutes celles lues par le code, qu’une variable secrète (`*_SECRET`, `*_KEY`, `*_PRIVATE`…) y reste vide et qu’aucune URL n’y porte d’identifiants.
