# Audit de MAT — ce qu’on reprend

Audit en lecture seule de `mairie-mezieres/app-mezieres` (v4.130, cache `mat-v4.130.0`) et `mairie-mezieres/chatbot-mairie-mezieres` (v6.9.0), le 5 décembre 2026.

Légende : **R** réutilisable tel quel · **A** à adapter · **M** propre à Mézières (non repris, ou repris comme donnée).

## 1. Frontend (PWA, JS sans framework ni build)

### Ordre de chargement

1. `js/mat-config.js` (synchrone, `window.MAT_API` en dur).
2. Scripts `defer`, dans l’ordre : `mat-utils` → `mat-core` → `mat-accessibility` → `mat-widgets` → `mat-ambiance` → `mat-agenda` → `mat-forms` → `mat-photos` → `mat-actus` → `mat-trombi` → `mat-mel` → `mat-perf` → `mat-plan-site` → `mat-jeu` → `mat-boot` → `mat-desktop`.
3. Injectés par `mat-boot` : `mat-pwa-notif`, `mat-dechets-notif`, `mat-eau8`, `mat-plui`, `mat-sondages`, `mat-saviez-vous`, `mat-conseil`.
4. À la demande (`matDifferer`) : `mat-associations`, `mat-entreprises`, `mat-guide-arrivee`, `mat-carte3d`.

`index.html` pèse 296 Ko (30 écrans en `<template data-lazy-ov>`, contenus en dur, 19 mentions de Mézières). Chaque fichier JS porte un `?v=` à reporter à trois endroits (ADR-0019 de MAT).

| Élément | Classe | Commentaire |
| --- | --- | --- |
| `mat-utils` (`matDaysUntil`, stockage, dates) | R | Leçons ADR-0031 (jours de calendrier) à garder |
| `mat-core` (overlays, `openOv`, `matDialogue`, Échap) | A | Retirer les contenus en dur |
| `mat-accessibility` (thèmes, taille de texte, déclaration RGAA) | A | Déclaration paramétrée par commune ; plancher à 16 px au lieu de 12 px |
| `mat-widgets` (météo, carburant, alerte, eau) | A | Coordonnées et stations issues de la configuration |
| `mat-agenda`, `mat-actus`, `mat-photos` (carrousel) | A | Source : API multi-communes, plus Google Calendar ni Facebook |
| `mat-forms` (signalement, demande, bug) | A | Cible : signalements en base, plus Trello |
| `mat-pwa-notif` (abonnement, relink des tokens, ADR-0034) | R | Logique de re-raccordement à reprendre telle quelle |
| `mat-mel` (UI + arbre embarqué en double de `data/mel-tree.json`) | A | Arbre servi par l’API, plus de double source |
| `mat-plan-site` | R | Le principe `PLAN_OUVERTURE` est générique |
| `mat-desktop` (≥ 1024 px, 3 colonnes) | A | Phase 2 (BF-40) |
| `mat-dechets-notif`, `mat-eau8` | A | Déchetteries en base (BF-07), VigiEau par commune |
| `mat-plui` (documents PLUi) | A | Généraliser en documents du territoire |
| `mat-boot` / `matDifferer` | R | Mécanisme de chargement différé à reprendre |
| `mat-perf` | R | |
| `service-worker.js` (SWR, précache, `?v=`) | A | Remplacer le `?v=` manuel par des noms hachés au build |
| `mat-ambiance` (ciel météo et festif), bandeau Mairie / Météo / Déchets / Manifestation, boutons Urgences et Personnalisation | A | Repris à la demande du porteur (décision 0031) : `public/essentiel.js` |
| `mat-conseil`, `mat-trombi`, `mat-carte3d`, `mat-jeu`, `mat-saviez-vous`, `mat-guide-arrivee`, `mat-associations`, `mat-entreprises`, `mat-partager`, `mat-atelier-fichiers` | M | Hors phase 1 ; à reprendre plus tard comme modules optionnels |
| `css/mat.css` (jetons de couleur, thèmes sombre et bleu) | A | Jetons pilotés par la palette de la commune |
| `fonts/` (Nunito variable, ADR-0040) | R | |
| `manifest.webmanifest` | A | Généré par commune |

### Tests et CI du frontend

36 specs Playwright (accessibilité, contraste, typographie, cibles, plan du site, etc.) et 10 scripts de contrôle en CI (`check-cache-bust`, `check-css`, `check-regex-compat`, `check-e2e-reseau`…).
**A** : les specs d’accessibilité (contraste, cibles, clavier, typographie, repères) et `couperReseauExterne` se reprennent avec peu d’adaptation. Les specs de contenu (conseil, école, jeu, carburant) sont **M**.

## 2. Backend (Express 5, Node ≥ 22, Redis Upstash en REST)

`app.js` monte 33 routeurs ; `index.js` lance le serveur, le polling météo et sécheresse et les rappels déchets. Environ 115 routes.

| Domaine | Routes | Classe |
| --- | --- | --- |
| Santé, ping, statut | `/health`, `/ping`, `/status` | R |
| MEL | `POST /mel`, `GET /mel/tree`, `/admin/mel-tree`, `/admin/mel-questions` | A |
| Actualités | `/actus`, `/admin/actus/*` (programmation, photos, média, publication Facebook) | A |
| Signalements, demandes, bugs | `/signal`, `/signalements`, `/admin/signals`, `/trello/webhook`, `/demande/repondre` | A (Trello → base) |
| Push | `/push/*`, `/notify/register-token`, `/admin/push/*` | A |
| Météo, eau, alertes | `/meteo/*`, `/eau/*`, `/env-local` | A |
| Carburant | `/carburant` | A (phase 2) |
| Idées, sondages, photos, réactions | `/idee*`, `/sondages*`, `/photos*`, `/saviezvous/:id` | A (phase 2) |
| Documents | `/docs/featured`, `/docs/temp`, `/docs/plui` | A (phase 2) |
| Stats | `/stats/track`, `/stats`, `/api/install-count` | A |
| Admin | `/admin/login` (mot de passe partagé), `/admin/dashboard`, `/admin/services/test`, `/admin/logs`, `/admin/purge` | A |
| Cron | `/cron/meteo`, `/cron/stats`, `/cron/backup`, `/cron/dechets`, `/cron/veille-presse` | A |
| Facebook webhook, Google Calendar proxy, migration, mascotte, entreprises, `/api/chemins`, `/api/parcours` | | M |

### Redis

Environ 70 clés `mat:*`, toutes mono-commune : `mat:actus`, `mat:signals`, `mat:subs`, `mat:notify:token:{uuid}`, `mat:mel:cache`, `mat:mel:questions:{jour}`, `mat:stats:socle` / `mat:stats:courant`, `mat:carburant:v11`, etc.
**Pattern buffer/flush** (`lib/stats-store.js`, `lib/store.js`) : compteurs accumulés en mémoire, écrits toutes les 5 min ; lecture par `redisGetResult` pour distinguer « clé absente » de « Redis injoignable » (ADR-0017). **A** : le pattern se transpose à PostgreSQL (upsert agrégé par jour et par commune), Redis devient un cache facultatif.

### MEL

Ordre de réponse (`generateMelReply`) :
1. `DIRECT_RULES` : environ 60 règles regex sur la question normalisée (minuscules, sans accents ni ponctuation), réponse instantanée sans IA.
2. Cache des réponses (`mat:mel:cache`, TTL selon la question).
3. Mistral (`mistral-small-latest`) avec contexte (`SOURCES` CCTVL, associations, agenda), sans autre modèle en repli.
4. Message d’échec.

Arbre de décision : `data/mel-tree.json` + copie dans `js/mat-mel.js` + clé `mat:mel:tree:data` (trois copies, divergence documentée par l’ADR-0013 du backend).
Garde-fous : quota par appareil et par IP, détection d’injection, journal des questions.
**Classement** : moteur (normalisation, ordre de priorité, quota, injection, cache) **R** ; règles nationales (CNI, passeport, état civil, élections, PACS, recensement, cerfa) **A**, à reprendre comme FAQ du niveau plateforme ; règles locales (école, crèche, LAEP, salle, bruit…) **M**, à reprendre comme FAQ de Mézières.

⚠️ **Écart de souveraineté** : `lib/mel.js` appelle encore **Claude Haiku** (SDK Anthropic) pour lire le PDF REMI ; `routes/admin-dashboard.js` interroge l’API Anthropic. À ne pas reprendre.

### Intégrations externes

| Service | Usage | Cible |
| --- | --- | --- |
| Render, Upstash, Cloudinary, Resend | Hébergement, Redis, photos, e-mails | Remplacés (Scaleway, PostgreSQL, Object Storage, SMTP UE) |
| Trello | Signalements, demandes | Supprimé (BF-11) |
| Google Calendar (iCal), Google Drive | Agenda, documents | Supprimé ; import iCal en lecture conservé (BF-10) |
| Facebook Graph | Webhook `#MAT`, publication | Hors périmètre phase 1 (question ouverte) |
| Mistral | MEL | Conservé |
| Anthropic | PDF REMI, tableau de bord | Supprimé |
| Open-Meteo, Météo-France, VigiEau, Vigicrues, prix-carburants, apicarto IGN, geo.api.gouv.fr, Géoportail | Données publiques | R/A : paramétrés par code INSEE |
| Sentry | Erreurs | A : facultatif, région UE |

### Tests du backend

39 fichiers `test/*.test.js` (`node:test` standalone, sans dépendance), dont `routes.test.js` sur `app.listen(0)`. **R** : le harnais et le découpage `app.js` / `index.js` (ADR-0006). Les tests de contenu (école, crèche, bruit, cerfa…) sont **M**, ou à reprendre en tests de données FAQ.

## 3. Écarts avec l’expression de besoin

1. Le besoin parle de « connexion GitHub actuelle » : l’admin de MAT se connecte en réalité par **mot de passe partagé** (`ADMIN_PASSWORD`, `ADMIN_PASSWORD2`). La cible (magic link) ne change pas.
2. MAT n’est pas entièrement Mistral (cf. Claude Haiku ci-dessus).
3. Les leçons des 57 ADR du frontend et 17 du backend restent valables ; les plus structurantes sont reprises dans `docs/decisions/`.
