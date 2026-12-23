# Instructions pour Claude Code — Territoire Avec Vous

Plateforme citoyenne multi-communes issue de MAT (Mézières Avec Toi). Premier territoire : CC des Terres du Val de Loire (25 communes).

## Aiguillage — lire avant d’agir

| Si la tâche touche à… | LIRE d’abord |
| --- | --- |
| Le besoin, le périmètre, les phases | `docs/expression-de-besoin.md` |
| Ce qu’on reprend de MAT, et d’où | `docs/audit-mat.md` |
| Bascule de Mézières (T22) : inventaire des fonctions de MAT (reprise, abandon, à trancher), contenus à migrer, points bloquants (abonnés push, service worker relais, demandes Trello en cours, associations sans site) | `docs/inventaire-mat.md` |
| **Plan de bascule de Mézières** (T22, jour J) : pièces encore à écrire (script de migration idempotent, service worker relais à `/service-worker.js`), décisions préalables, script clé par clé (lus = importés + écartés), déroulé de J, MAT gardé 30 jours, retour arrière par le DNS et sa répétition | `docs/bascule-mezieres.md` puis `docs/inventaire-mat.md` |
| Conteneurs, flux, environnements, CI | `docs/architecture.md` |
| Tables, RLS, fonctions d’entrée | `db/migrations/` (référence), `docs/schema.sql` (conception), puis `docs/decisions/0003-…` et `0018-…` (FK composites, politique des fonctions d’entrée) |
| Un choix structurant (pourquoi X) | `docs/decisions/` — une fiche par décision |
| Le plan de la phase 1 | `docs/tickets-phase1.md` |
| Ce qui n’est pas tranché | `docs/risques-et-questions.md` |
| Commandes, migrations, tests, CI, contrôles (apostrophe, `.env.example`, secrets) | `README.md` puis `docs/decisions/0017-…` |
| Adresses (hôte + chemin), routes relatives, connexion et sessions des admins | `docs/decisions/0019-…` puis `README.md` (T05, T07) |
| Accès aux consoles : code à 6 chiffres (session d’**un an glissant** dans le navigateur de l’élu, pas celui de la messagerie — migration `0039`), choix de la console (`?console=`, cookie qui n’ordonne que des rôles détenus), « Vos consoles », lien « Espace élus » en pied de page | `docs/decisions/0061-…` puis `db/migrations/0036_acces_consoles.sql` et `tests/db/acces-consoles.test.js` |
| Super-admin dans la console d’une mairie (contrôle de la mise en place) : rôle de la mairie sous la RLS de la mairie (rien d’élargi), rôle réel prioritaire, `intervention = true` au journal, onglet « Consoles des mairies », passage sans e-mail par `app.passage_console` (session super-admin de la plateforme exigée) | `docs/decisions/0071-…` puis `db/migrations/0051_super_admin_dans_les_communes.sql` et `tests/db/acces-consoles.test.js` |
| Console du territoire, interventions dans une commune, publication ciblée | `docs/decisions/0020-…` puis `README.md` (T08) |
| Fiche commune, préremplissage (Annuaire, RNE, Géoportail de l’Urbanisme), état « à vérifier » | `docs/decisions/0021-…` puis `README.md` (T10) |
| Fichiers : stockage S3, URL présignées, contrôle après envoi, compression navigateur | `docs/decisions/0007-…` puis `README.md` (T11) |
| Identité de la commune, palette fermée et contrastes | `docs/decisions/0011-…`, `lib/palette.js` puis `README.md` (T09) |
| Actualités, agenda iCal, notifications push, tâches planifiées | `docs/decisions/0022-…` puis `README.md` (T13) |
| Accueil 3 × 3, tuiles, pied de page et pages obligatoires (plan du site, mentions, RGPD, accessibilité) | `docs/decisions/0023-…` puis `README.md` (T12) |
| Accueil sur le modèle de MAT : rubriques, un écran par tuile (pas de doublon), fête du jour, police Nunito | `docs/decisions/0033-…` puis `lib/pages.js` et `tests/e2e/accueil.test.js` |
| Accueil à l’identique de MAT : bandeau (saint du jour, version et nouveautés, installations, logo), 12 tuiles et icônes de MAT, animation MEL, écrans « à venir » | `docs/decisions/0034-…` puis `db/migrations/0017_accueil_mat.sql` et `data/nouveautes.json` |
| Ciel météo et fêtes de MAT, personnalisation (contraste, daltonien, lecture vocale…), **aperçu des ambiances** (5 appuis sur le titre de Personnalisation, mémoire seule, bandeau « APERÇU »), pied de page, guide « Je viens d’emménager » | `docs/decisions/0035-…` puis `data/guide-arrivee.json` et `public/coquille.js` |
| Signalements : formulaire sans compte, jeton de suivi, e-mail aux destinataires, note interne jamais envoyée | `docs/decisions/0014-…` puis `README.md` (T14) |
| Météo, vigilance, crues, risques, restrictions d’eau (sources, cache, « indisponible ») | `docs/decisions/0024-…` puis `README.md` (T15) |
| Déchetteries (sites du territoire, horaires été/hiver, ouverte/fermée à l’heure de Paris) | `docs/decisions/0025-…` puis `README.md` (T16) |
| Urbanisme : zone au point, règles du PLU (super-admin seul), commune sans PLU | `docs/decisions/0013-…`, `0026-…` puis `README.md` (T17) |
| MEL : ordre FAQ → arbre → cache → Mistral, règles nationales en FAQ plateforme, budget, mail de correction, purge 30 jours | `docs/decisions/0008-…`, `0027-…` puis `README.md` (T18) |
| Tronc commun de MEL : national en FAQ de la plateforme ; règles d’un département ou d’une intercommunalité en **modèles** (`data/mel-modeles.json`, rattachés à un département ou à un SIREN relevé, jamais deviné) que l’intercommunalité ajoute en un clic | `docs/decisions/0060-…` puis `lib/mel-modeles.js` et `tests/db/mel-tronc-commun.test.js` |
| Catégories de MEL (comme l’arbre de MAT) : liste fermée en base **et** dans `lib/mel-categories.js`, catégorie obligatoire pour un modèle, « parcourir = demander » (la réponse affichée est celle que MEL donnerait) | `docs/decisions/0065-…` puis `lib/mel-categories.js` et `tests/db/mel-categories.test.js` |
| Supervision : mail quotidien, alertes immédiates (une fois par clé), anomalies des espaces admin | `docs/decisions/0028-…` puis `README.md` (T19) |
| L’essentiel de l’accueil (cartes Mairie, Météo, Déchets, Prochaine manifestation), Urgences, Personnalisation, ciel météo et festif | `docs/decisions/0031-…` puis `public/essentiel.js` et `README.md` |
| **En-têtes de sécurité** (CSP sans `unsafe-inline` pour les scripts : empreintes des scripts en ligne des gabarits calculées au démarrage ; hôtes que le **navigateur** contacte listés dans `HOTES_NAVIGATEUR`, sinon bloqués en silence ; HSTS en HTTPS seulement) et **limites de débit en base** (partagées entre instances, empreinte salée, jamais d’adresse IP) ; ⛔ toute violation de CSP fait échouer une spec E2E | `docs/decisions/0078-…` puis `lib/securite.js`, `lib/limite.js` et `tests/e2e/reseau.js` |
| Version bureau (≥ 1024 px) : celle de MAT recopiée (bandeau sur la **photo choisie par la mairie**, voile au pire cas, barre = tuiles de la commune, trois colonnes de cartes, sorties), même page, écart ≤ 25 % ; écarts notés (couleurs, 12 px, rando/photos/collectes non repris) | `docs/decisions/0074-…` puis `0029-…`, `lib/pages.js` (`bureauHtml`) et `tests/e2e/bureau.test.js` |
| Déploiement, recette (image unique, préparation au démarrage, données fictives refusées en base, Render) | `docs/decisions/0032-…` puis `docs/deploiement.md` |
| **Mise en production** (Scaleway) : procédure pas à pas, variables obligatoires contrôlées au démarrage (une absente = démarrage refusé, `TRUST_PROXY` compris), domaine d’une commune par `scripts/ajouter-domaine.js` puis redémarrage | `docs/deploiement.md` (« Production ») puis `docs/decisions/0081-…` et `lib/config-production.js` |
| **RGPD** : registres (commune, intercommunalité) et contrat de sous-traitance à signer ; responsable = chaque commune (⚠️ la page habitant dit encore l’intercommunalité) ; ⛔ une durée affichée aux habitants doit être **appliquée par une purge** (`app.purger_rgpd`, chaque heure, photos comprises) — changer une durée = migration **et** texte de la page dans la même PR ; ⚠️ RLS forcée : une table purgée sans politique `purge_rgpd` « efface » 0 ligne sans erreur | `docs/rgpd/README.md` puis `docs/decisions/0082-…`, `db/migrations/0060_purges_rgpd.sql` et `tests/db/purge-rgpd.test.js` |
| Sauvegarde et restauration : ⛔ jamais `pg_dump` seul (RLS forcée : échec, ou tables vides avec `--enable-row-security`) ; copie en contexte super-admin, comptes réels dans la même image, restauration comparée table par table ; recette chaque nuit | `docs/decisions/0059-…` puis `scripts/sauvegarder.js` et `tests/db/sauvegarde.test.js` |
| Restaurer la recette pour de vrai (base Render expirée) : workflow à la demande, saisie `RESTAURER`, copie de sécurité d’abord, ⛔ restauration en **une transaction** (`DROP OWNED` puis la copie : un échec ne change rien), la base n’est jamais vide (le service l’amorce) | `docs/decisions/0064-…` puis `scripts/restaurer.js` et `tests/db/sauvegarde.test.js` |
| Ouvrir la plateforme à une autre intercommunalité : **une installation par intercommunalité** (sa base, son serveur, son contrat), même image, aucun code par territoire ; pas de kit ; versions numérotées à construire à la 2ᵉ intercommunalité | `docs/decisions/0073-…` |
| Production : Scaleway tout en un, chiffrage (conteneur toujours actif, base, S3, e-mails TEM, Mistral), volume d’e-mails, météo (Open-Meteo gardé, Météo-France pour la vigilance), ce qui reste hors de France | `docs/decisions/0053-…` |
| Déchetteries : import depuis Publidata « Mes déchets » (horaires `opening_hours` → été / hiver), saisie dans la console ; console du super-admin | `docs/decisions/0038-…` puis `lib/publidata.js` et `tests/publidata.test.js` |
| Charte de MAT : écrans habitant, cases, bouton retour ; console (bandeau, onglets, cartes), message d’enregistrement fixe, bouton grisé sans modification | `docs/decisions/0039-…` puis `gabarits/page.html` et `gabarits/coquille.html` |
| Console d’administration à onglets (commune, intercommunalité), saisie de la fiche mairie | `docs/decisions/0036-…` puis `public/gestion.js` et `tests/e2e/console-onglets.test.js` |
| Territoire côté habitant : changer de commune, communes suivies, notifications par source (commune, intercommunalité, suivies) | `docs/decisions/0037-…` puis `db/migrations/0018_territoire_fluide.sql` et `tests/db/territoire-fluide.test.js` |
| Boîte à idées, vue générale (fréquentation sans identifiant, à traiter, activité), carte des signalements (Leaflet auto-hébergé, Plan IGN), catégories de signalement | `docs/decisions/0040-…` puis `db/migrations/0019_idees_statistiques_carte.sql` et `tests/e2e/idees.test.js` |
| Photos et vidéo des actualités (engagement d’accessibilité exigé par la base), logo de la commune, liens externes (pictogramme ou logo), tuiles non proposées | `docs/decisions/0041-…` puis `db/migrations/0020_tuiles_liens_video.sql` et `tests/e2e/actu-medias.test.js` |
| MEL : FAQ saisie par la mairie, lecture du site de la commune (mot pour mot, sans IA, garde-fous SSRF) ; onglet « Mise en service » | `docs/decisions/0042-…` puis `lib/scan-site.js` et `tests/scan-site.test.js` |
| Fenêtre météo de MAT (`/api/meteo`, vigilance du département, air et pollens), cache de la prévision et repli daté sur un 429 | `docs/decisions/0043-…` puis `public/meteo-mat.js` et `tests/e2e/meteo.test.js` |
| Carte « 💧 Eau » de MAT (pluie, humidité, cours d’eau, nappe, restrictions, crues) et risques : stations Hub’Eau **jamais en dur**, la plus proche de la mairie avec des relevés récents, corrigée ou masquée par la mairie ; ⚠️ `hubeau.eaufrance.fr` injoignable en dev, à vérifier en recette | `docs/decisions/0069-…` puis `lib/eau-stations.js` et `tests/db/stations-eau.test.js` |
| Signalements et idées à l’identique de MAT : six catégories par défaut à la création d’une commune, e-mail de repli à la mairie, catégorie par boutons, photo appareil / galerie, GPS, écran de succès ; thèmes et tris des idées de MAT | `docs/decisions/0044-…` puis `db/migrations/0021_signalements_idees_mat.sql` et `tests/e2e/signalement.test.js` |
| Signaler partout sur le territoire : commune du point (serveur, `geo.api.gouv.fr`), liste en repli, écriture dans le contexte public de la commune du lieu (vérifiée servie et du territoire), `commune_origine_id`, suivi depuis l’app de l’habitant (T24) ; transmission à l’intercommunalité par e-mail depuis la console de la mairie (T25 : envoi d’abord, marquage ensuite ; photo jointe lue par le serveur, ni contact ni jeton ; adresse réglée par l’intercommunalité seule) | `docs/decisions/0056-…` puis `tests/db/transmission.test.js` |
| Mutualisation du territoire : services intercommunaux (fiche unique, horaires non recopiés), marchés du territoire, FAQ de MEL proposée par une mairie et validée par l’intercommunalité | `docs/decisions/0057-…` puis `db/migrations/0029_services_intercommunaux.sql` et `tests/db/services.test.js` (T26), `db/migrations/0031_marches.sql`, `lib/marches.js` et `tests/db/marches.test.js` (T27), `db/migrations/0032_faq_partagee.sql`, `lib/faq-partage.js` et `tests/db/faq-partage.test.js` (T28) |
| Carburants : autour de la mairie par défaut, « Autour de moi » (position arrondie, jamais enregistrée), distance à vol d’oiseau, relevé le plus récent et sa date, enseigne jamais devinée : lue dans OpenStreetMap **par l’identifiant officiel** (`ref:FR:prix-carburants` + `brand`, une fois par jour), le nom saisi par l’intercommunalité passant avant ; tâche horaire, flux en panne ⇒ derniers prix gardés et alerte | `docs/decisions/0058-…` puis `db/migrations/0033_carburants.sql`, `0040_carburants_enseignes.sql`, `0041_rayon_15_et_carte_carburants.sql` (rayon 15 km par défaut, carte « Voir la carte »), `lib/carburants.js`, `public/carburants.js` et `tests/db/carburants.test.js` (T29) |
| Bus et trains : horaires lus dans les données ouvertes GTFS (Rémi, SNCF), jamais recopiés des fiches ; arrêts automatiques (car à 2 km, deux gares les mieux desservies à 10 km) puis affinés par la mairie ; horaires théoriques datés (temps réel : ligne suivante) | `docs/decisions/0062-…` puis `db/migrations/0037_transports.sql`, `lib/gtfs.js` et `tests/db/transports.test.js` (T30) |
| Info trafic (retards, suppressions, alertes) : flux GTFS-RT lus toutes les 2 min (lignes de `transport_flux`, jamais du code), rapprochés par trajet + jour de service + quai ; absent du flux ≠ « à l’heure » ; rien d’un flux non relu depuis 15 min ; tester un nouveau flux (Rémi) avec `scripts/tester-flux-rt.js` | `docs/decisions/0063-…` puis `lib/gtfs-rt.js`, `lib/transports-rt.js` et `tests/transports-rt.test.js` (T30) |
| Déchetterie par défaut (mairie) et « Ma déchetterie » (habitant, sur le téléphone) | `docs/decisions/0047-…` puis `db/migrations/0022_dechetterie_par_defaut.sql` et `tests/db/dechetteries.test.js` |
| Écran Déchets comme MAT : carte « Ma déchetterie » (horaires été / hiver regroupés), autres sites repliés, encarts de collecte au-dessus | `docs/decisions/0055-…` puis `tests/e2e/dechets.test.js` |
| Installation : icône par commune (PNG tiré du logo dans le navigateur), `icone.png`, bandeau et étapes de MAT | `docs/decisions/0048-…` puis `public/compression.js` (`iconeDepuis`) et `tests/e2e/bandeau-installation.test.js` |
| **Logos des communes en recette** (`data/logos-recette/<slug>.png` et `<slug>-icone.png`, relevés sur les sites des mairies, détourés, liseré blanc) : posés au démarrage, **recette seulement**, jamais par-dessus un logo de mairie ni une seconde fois après un retrait ; ⛔ un logo appartient à la commune : son accord avant toute production | `docs/decisions/0086-…` puis `lib/logos-recette.js` et `tests/db/logos-recette.test.js` |
| « Mon village en 3D » (carte 3D de MAT, panneau plein écran ouvert depuis l’écran Urbanisme) : paramètres de la commune lus en base (`api/carte3d`), règles = `plu_regle` (`api/plu/regles`), couleurs par famille de zone, communes du territoire en base ; écarts avec MAT | `docs/decisions/0049-…` puis `public/carte3d.js` et `tests/e2e/carte3d.test.js` |
| Console du super-admin (règles du PLU, ouvrir un territoire, budget de l’IA) ; aucun « ton sur ton » mesuré sur le rendu (texte 4,5:1, champs 3:1, boutons 1,5:1), auto-contrôle du détecteur | `docs/decisions/0050-…` puis `tests/e2e/mesure-contraste.js` et `tests/e2e/ton-sur-ton.test.js` |
| Écrans (fond crème, cartes blanches, en-tête en héros), écran Ma mairie (état, actions rapides, horaires du jour), pavé de date de l’agenda ; contrôle des **surfaces** ton sur ton | `docs/decisions/0051-…` puis `tests/e2e/ton-sur-ton.test.js` |
| Écrans en panneau plein écran comme MAT (voile, 520 px, en-tête collant, croix, Échap, page inerte) | `docs/decisions/0052-…` puis `public/coquille.js` (`ecrans`) et `tests/e2e/accueil.test.js` |
| Marchés proposés par l’office de tourisme : relevés dans `data/marches-modeles.json` (SIREN + nom de commune, jamais un code INSEE), ajoutés en un clic par la mairie, source affichée à l’habitant puis effacée si la mairie modifie ; sources étudiées (DATAtourisme, OSM, data.gouv.fr) | `docs/decisions/0067-…` puis `lib/marches-modeles.js` et `tests/db/marches.test.js` |
| Agenda importé d’OpenAgenda : par commune (identifiant ou adresse), lu par le serveur (`OPENAGENDA_API_KEY`), **seuls les événements situés dans la commune** (INSEE, sinon ville), pas de doublon d’une saisie ou d’un iCal, panne ⇒ rien retiré, lecture seule comme l’iCal ; ⚠️ `api.openagenda.com` injoignable en dev : à vérifier en recette | `docs/decisions/0066-…` puis `lib/openagenda.js` et `tests/db/openagenda.test.js` |
| **Événements — sorties autour de nous** (bouton de MAT ; tuile facultative, rubrique des « Marchés », toujours au plan du site) : agendas OpenAgenda **choisis par l’intercommunalité** (proposés depuis `data/sorties-modeles.json`, rattachés à un département, ou collés à la main — aucun dans le code), distance mesurée **au lieu de l’événement** (sans coordonnées = pas gardé), doublons écartés à l’affichage (même uid, ou même jour + titre ; l’agenda du territoire passe devant), panne ⇒ rien retiré ; ⚠️ `api.openagenda.com` injoignable en dev | `docs/decisions/0072-…` puis `lib/sorties.js` et `tests/db/sorties.test.js` |
| **« Autour de moi » partout** (déchets, marchés, événements, services) et bandeau d’accueil « Vous êtes à … » : l’**adresse** garde l’identité de la commune, la **position** ne choisit que le service ; position arrondie, jamais enregistrée, gardée en mémoire de la page seulement ; commune du point par le serveur (`geo.api.gouv.fr`) ; une donnée absente omet la ligne — ⛔ **bandeau retiré de l’accueil** (décision 0080) | `docs/decisions/0075-…` puis `0080-…`, `db/migrations/0054_autour_de_moi.sql`, `tests/db/autour.test.js` et `tests/e2e/autour.test.js` |
| **Hors du territoire, inviter à écrire à sa mairie** (carte sous les filtres des six écrans « Autour de moi », ⛔ jamais à l’accueil) : `mailto:` depuis la messagerie de l’habitant (le serveur n’envoie rien), adresse de la mairie lue dans l’Annuaire (jamais devinée, sinon pas de bouton), lien vers la page à deux portes de `mat-communes` (commune seule → MAT, intercommunalité → TAV) ; `api/autour` demandée une fois par position | `docs/decisions/0085-…` puis `0077-…`, `lib/invitation.js` et `tests/e2e/autour.test.js` |
| **Vitesse du démarrage** : seul l’accueil (et les actualités, pour la pastille) se charge à l’ouverture ; un écran se remplit à sa **première ouverture** (`ECRANS_A_LA_DEMANDE`), le bureau au-delà de 1024 px seulement ; ⛔ une fonction qui alimente l’accueil ne se diffère pas ; `modulepreload` à garder en phase avec les `import` de `coquille.js` | `docs/decisions/0083-…` puis `public/coquille.js` (fin du fichier) |
| **Fichiers versionnés par leur contenu** (`?v=<empreinte>` calculée au démarrage, servi `immutable` ; références réécrites dans les gabarits et les scripts ; ⛔ `sw.js` jamais versionné ; un nouveau fichier entre dans `STATIQUES` et se cite `'./nom'`, `'nom'` ou `` `${base}nom` ``) | `docs/decisions/0084-…` puis `routes/commune.js` et `tests/e2e/demarrage.test.js` |
| **Thème bleu par défaut et écran d’ouverture** : défaut jamais écrit dans `tav_personnalisation` (`DEFAUTS_PERSO` + script de tête, à garder en phase), « Couleur de la commune » = `commune` ; `background_color` et `theme_color` du manifeste = `FOND_LANCEMENT`, `<meta theme-color>` accordé au thème (`data-commune`) ; écran d’ouverture une fois par visite, ~1 s, sans clic, immobile sans animations ; accueil gardé par le service worker (réseau d’abord, copie au-delà de 1,2 s ou hors connexion) | `docs/decisions/0079-…` puis `gabarits/coquille.html` (`#lancement`) et `tests/e2e/lancement.test.js` |
| **Vue générale de l’intercommunalité et de la plateforme** (onglet « Vue générale » : tuiles illustrées, tendance, visites par jour, classements, tableau commune par commune ; abonnés en nombres seulement) | `docs/decisions/0076-…` puis `lib/vue-generale.js` et `tests/db/publications.test.js` |
| Agenda du territoire : toutes les manifestations de la comcom (fonction d’entrée `app.agenda_territoire`), commune d’origine et distance entre mairies, filtre « Autour de nous » au rayon de la mairie ; l’écran « Événements » de MAT est revenu à part (décision 0072) | `docs/decisions/0054-…` puis `tests/db/agenda-territoire.test.js` |
| Entreprises et associations : publiées **sans relecture** (les grosses communes ne valideront pas) ; associations lues sur la **page du site communal** (mot pour mot, sans IA), entreprises dans Sirene filtré par codes NAF ; correction par les intéressés (SIRET / n° RNA + code envoyé à l’adresse **connue** de la fiche d’abord — SIRET et RNA sont publics ; retrait = masque réversible ; mail quotidien à la mairie), « Masquer » seul geste de la mairie ; page lue sans association = échec, jamais « 0 » ; pas de RNA brut | `docs/decisions/0068-…` puis `docs/tickets-phase1.md` (T31), `db/migrations/0046_annuaire.sql`, `0047_annuaire_interesses.sql`, `lib/annuaire.js`, `lib/annuaire-interesses.js` et `tests/db/annuaire-interesses.test.js` |
| Conseil municipal : trombinoscope (fonction, délégation, photo **avec accord exigé par la base**, vignette tirée dans le navigateur), commissions et représentations dans la fiche de l’élu, liste de départ du RNE à la demande ; ni âge, ni profession, ni mandats | `docs/decisions/0070-…` puis `db/migrations/0050_conseil_municipal.sql`, `lib/conseil.js` et `tests/db/conseil.test.js` |
| Fenêtre « Urgences » au format de MAT, écarts (numéros locaux, erreurs de MAT non reprises) | `docs/decisions/0046-…` puis `lib/pages.js` (`urgencesHtml`) |
| Tailles (polices, boutons, tuiles, pied de page) recopiées de MAT ; seuils mesurés : texte ≥ 12 px, cibles ≥ 24 px | `docs/decisions/0045-…` puis `gabarits/coquille.html` |
| Film de présentation aux maires (`film/`) : la page est le film, tout mouvement fonction de `t` (⛔ aucune animation CSS), rendu Playwright → ffmpeg par tuyau, table des scènes, aucune affirmation sans source | `film/README.md` |
| Formulaire d’arrivée : étapes obligatoires lues en base, passage « active », calendrier J-30 → J+30, kit QR / affiche / article | `docs/decisions/0030-…` puis `README.md` (T20) |

Règle d’or : vérifier qu’une fonctionnalité n’existe pas déjà (code, doc, MAT) avant de la construire.

## ⛔ On calque MAT — on ne réinvente pas (demande du porteur, 6 décembre 2026)

TAV **recopie** MAT : écrans, libellés, pictogrammes, ordre, **tailles** (polices, boutons, marges, pied de page), comportements. Avant d’écrire un écran, ouvrir son équivalent dans `mairie-mezieres/app-mezieres` (`index.html`, `css/mat.css`, `js/mat-*.js`) et le reprendre tel quel, en remplaçant seulement ce qui est propre à Mézières par des données lues en base. Les écarts (multi-communes, nouveautés) se décident **au cas par cas avec le porteur**, jamais de notre propre chef ; un écart retenu se note dans la décision de l’écran.

## Règles non négociables

1. **MAT est en lecture seule.** Les dépôts `mairie-mezieres/app-mezieres` et `mairie-mezieres/chatbot-mairie-mezieres` s’auditent, ne se modifient jamais.
2. **Cloisonnement par la base.** RLS activée **et forcée** sur toute table métier ; le rôle `tav_app` n’a ni `BYPASSRLS` ni la propriété des tables. Toute requête passe par `withContext()`. Toute FK vers une donnée communale est **composite** `(id, commune_id)` : une FK simple ignore la RLS. Une table sans politique fait échouer la CI.
3. **Aucun code propre à une commune.** Tout ce qui varie (nom, couleurs, tuiles, modules, FAQ, PLU) est en base. Aucun code INSEE ni nom de commune en dur.
4. **Portabilité.** Node 22 LTS, PostgreSQL standard sans extension, image Docker unique, toute la configuration en variables d’environnement (`.env.example`). Rien de spécifique à un hébergeur.
5. **Souveraineté.** IA : Mistral uniquement. Hébergement, base, fichiers, e-mails en France ou dans l’UE.
6. **Aucun secret dans le dépôt**, ni dans un exemple, un test ou un commentaire.
7. **Libellés** : apostrophe typographique ’ (U+2019), jamais `'`. Contrôlé en CI.
8. **Accessibilité, aux seuils de MAT** (décision 0045) : tailles recopiées de MAT, plancher de texte 12 px (MAT ADR-0017), cibles ≥ 24 px (WCAG 2.5.8, comme MAT), la loupe « Personnalisation » pour agrandir ; contraste AA (palette fermée, décision 0011), RGAA. Mesurer sur le rendu, pas sur la déclaration CSS.
9. **Tests de cloisonnement d’abord** : toute nouvelle table ou route arrive avec son test « A ne voit ni ne modifie B ».
10. **Ne rien inventer** : une donnée absente s’affiche « indisponible », jamais une valeur par défaut (leçon MAT).

## Leçons héritées de MAT (à ne pas réapprendre)

- Une lecture qui ne distingue pas « absent » de « panne », suivie d’une réécriture, détruit la donnée (ADR-0017 backend).
- Un abonnement push en 404/410 se met à nul, il ne se supprime pas ; le re-raccordement passe avant tout garde-fou (ADR-0034).
- Un nombre de jours se compte en dates de calendrier, pas en durée (ADR-0031).
- Pas d’assertion « regard en arrière » dans les regex servies : Safari < 16.4 rejette tout le fichier (ADR-0055).
- Les tests E2E coupent le réseau externe : la CI n’est pas un habitant (ADR-0048).
- Un `try/catch` synchrone ne protège pas un appel `async` (ADR-0032).

## Fusion des PR pendant le développement du pilote

Autorisation du porteur (5 décembre 2026), **valable jusqu’à la mise en production** : Claude fusionne lui-même ses PR, sans attendre de relecture humaine, aux conditions suivantes, toutes vérifiées sur le dernier commit de la PR :

- les trois jobs de CI (`Contrôles et tests`, `PostgreSQL 16 et migrations`, `Aucun secret (gitleaks)`) sont **verts** ; « aucun job » ou « en cours » n’est pas vert ;
- aucun conflit (`mergeable_state` = `clean`) ;
- la PR est celle de Claude, ouverte pour un ticket ou une demande du porteur ; jamais une PR d’un tiers ou d’un robot ;
- fusion par commit de fusion (`merge`), en épinglant le `sha` vérifié.

Après une fusion (demande du porteur, 18 décembre 2026) :

- **dire la version attendue** sur l’application (« vX · Nouveautés » de l’entête = 1ʳᵉ entrée de `data/nouveautes.json`) ;
- **vérifier la CI de `main`** sur le commit de fusion : Render ne déploie que si les contrôles passent (`autoDeployTrigger: checksPass`). `main` rouge = rien n’est déployé, l’habitant reste sur l’ancienne version : corriger aussitôt et le dire.

CI rouge ou conflit : on ne fusionne pas, on corrige ou on signale au porteur. ⛔ **Dès qu’un environnement de production existe**, cette autorisation tombe : Claude ne fusionne plus que vers `develop` (recette), le passage `develop` → `main` revient au porteur. Mettre ce paragraphe à jour à ce moment-là.

## Édition de fichiers

Utiliser l’outil `Edit`. Après toute édition par script : `ls -la` et `git diff --stat --cached` avant de commiter ; une variation de taille sans rapport = STOP (incident MAT du 1ᵉʳ août 2026).

## Documentation

Toute évolution met à jour la doc concernée dans la même PR ; toute décision structurante ajoute une fiche dans `docs/decisions/` (modèle `0000-modele.md`) et une ligne au tableau ci-dessus si besoin.
