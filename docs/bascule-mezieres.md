# Plan de bascule de Mézières (T22)

Passer `mezieres-lez-clery.fr` de MAT à la plateforme **sans perdre un abonné**, avec un retour arrière possible à tout moment de la première semaine.

Prérequis : `docs/inventaire-mat.md` (ce qu’on reprend), `docs/deploiement.md` « Production » (l’installation), décisions 0081 (domaines) et 0082 (purges). MAT reste en **lecture seule** : rien de ce plan ne modifie ses dépôts.

## 0. Ce qui manque encore (à écrire avant la répétition)

| Pièce | État | Contenu |
| --- | --- | --- |
| Script de migration `scripts/migrer-mat.js` | **à écrire** | Lit un export JSON des clés Redis de MAT (fichier, jamais une connexion à la base de MAT) et les données statiques du dépôt MAT ; écrit dans TAV en contexte super-admin ; **idempotent** (rejouable, aucun doublon) ; rapport chiffré source → cible, clé par clé. |
| Service worker relais à `/service-worker.js` | **à écrire** | Script servi à l’adresse de MAT : vide les caches `mat-v*`, s’active aussitôt (`skipWaiting`, `clients.claim`), recharge les onglets ouverts. Il ne désinscrit **pas** la registration : c’est elle qui porte l’abonnement push. TAV s’inscrit ensuite à la même portée `/`, la registration change de script sans changer d’abonnement. |
| Manifeste compatible | **à vérifier** | MAT : `start_url` et `id` = `./`. Si l’`id` du manifeste de TAV diffère, Android peut proposer une **seconde** installation au lieu de mettre à jour la première. |

Ces trois pièces arrivent dans une PR dédiée, avec leurs tests ; ce plan ne les suppose pas faites.

## 1. Décisions à prendre avant J-30 (porteur, mairie)

1. **Signer l’inventaire** (`docs/inventaire-mat.md` §5), y compris les points « à trancher ».
2. **Demandes Trello en cours** (§4.2). Recommandation : **ne pas les migrer**. Le backend de MAT reste allumé 30 jours (§5) : le webhook Trello continue d’envoyer les réponses aux habitants, avec les mêmes clés VAPID, donc vers les mêmes téléphones. Seule différence : le clic sur la notification ouvre désormais TAV, pas le suivi de MAT — la réponse est lisible dans la notification elle-même (600 caractères).
3. **Abonnés « météo » et « déchets » seuls** (`mat:subs:meteo`, `mat:subs:dechets`). TAV n’a qu’un abonnement par appareil (commune, territoire, communes suivies, niveau d’alerte météo depuis la décision 0093 : `mat:subs:meteo` → `vigilance_min` = `minLevel`, le reste à `false`, devient possible). Les importer en abonnement « commune » changerait ce qu’ils ont accepté. Recommandation : n’importer que `mat:subs` ; envoyer depuis MAT, à J-7, un dernier message aux seuls abonnés météo/déchets les invitant à réactiver les alertes après la bascule.
4. **Associations sans site** (§4.3) et **photos des élus** (accord de publication exigé par la base, décision 0070) : recueillir les accords avant la migration, sinon les fiches partent sans photo.
5. **Date de J** : un mardi ou un mercredi hors vacances scolaires, hors conseil municipal, hors vigilance météo annoncée. Jamais un vendredi.

## 2. J-30 → J-8 : préparer

| Étape | Qui | Vérification |
| --- | --- | --- |
| Production installée (T21, `docs/deploiement.md` « Production ») | porteur + Claude | `/sante` répond, sauvegarde nocturne restaurée une fois |
| Mézières créée sur la plateforme, fiche commune vérifiée (décision 0021) | mairie | aucun champ « à vérifier » restant |
| **Clés VAPID de MAT** reportées dans `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` de la production (copiées depuis l’environnement Render de MAT, jamais par le dépôt ni par un message) ; `VAPID_SUBJECT` = celui de MAT | porteur | la clé publique servie par TAV est **identique** à celle de MAT (comparer les deux en clair : c’est une clé publique) |
| ⚠️ Ces clés deviennent celles de **toute** l’installation (une installation par intercommunalité, décision 0073) : acceptable, elles ne sont propres à aucune commune | — | noté ici |
| Baisser le TTL DNS de `mezieres-lez-clery.fr` à 300 s | porteur | `dig +noall +answer mezieres-lez-clery.fr` montre 300 |
| **Répétition complète** sur une copie (§3 en entier, y compris le retour arrière §6) sur un domaine d’essai du porteur | Claude + porteur | rapport de migration archivé, durées mesurées |

## 3. Le script de migration (répété à J-14, rejoué à J)

Ordre et contrôles, clé par clé (source → cible, voir l’inventaire §3) :

1. **Export** : copie de toutes les clés `mat:*` utiles en un fichier JSON daté, conservé chiffré hors du dépôt. Le script ne lit **que** ce fichier.
2. **Actualités** (`mat:actus`) → publications. Chaque photo, vidéo ou son est **téléchargé depuis Cloudinary et déposé dans S3** ; rien ne doit pointer vers Cloudinary à la fin (contrôle : aucune URL `res.cloudinary.com` en base). Une vidéo ou un son garde son engagement d’accessibilité (décision 0041) : sans lui, la base refuse — on le note au rapport, on ne force pas.
3. **MEL** : arbre (`mat:mel:tree:data`, la seule copie éditée par la mairie) et règles locales de `DIRECT_RULES` → FAQ de Mézières avec catégorie (décision 0065). Les règles nationales sont déjà en FAQ plateforme : ne pas les dupliquer. Aucun montant, aucun nom de personnel (leçons MAT ADR-0029, 0038).
4. **Catégories de signalement**, **élus** (photos avec accord seulement), **règles du PLU** (`plu_regle`, super-admin), **associations** selon §1.4.
5. **Compteur d’installations** (`services.installation`) → `commune_installation.nombre`.
6. **Abonnements push** (`mat:subs`) → `push_abonnement` : `endpoint`, `cle_p256dh`, `cle_auth`, commune = Mézières, `ma_commune = true`, `mon_territoire = true`. Dédoublonnage **par endpoint** (contrainte d’unicité de la table). Un abonnement sans clés complètes est écarté et compté.
7. **Non migrés** : statistiques (polluées, MAT ADR-0048), signalements et demandes (restent dans Trello, §1.2), idées/sondages/photos des habitants selon la décision de l’inventaire (n° 14, 34).

Le rapport doit **égaliser** pour chaque clé : lus = importés + écartés (avec motif). Un écart non expliqué = STOP, pas de bascule.

## 4. Jour J (fenêtre de 2 h, matin)

| Heure | Action | Contrôle — sinon retour arrière |
| --- | --- | --- |
| H-24 | Gel des publications dans l’admin de MAT (consigne à la mairie) | aucune actu créée depuis |
| H0 | Export Redis final, migration (§3) sur la production | rapport égal, clé par clé |
| H0+20 | `node scripts/ajouter-domaine.js mezieres-lez-clery.fr <slug> <e-mail super-admin>` puis redémarrage ; domaine personnalisé déclaré chez Scaleway | `curl -H 'Host: mezieres-lez-clery.fr'` sur le conteneur rend l’accueil de Mézières |
| H0+30 | **Bascule DNS** : l’enregistrement de `mezieres-lez-clery.fr` passe de GitHub Pages au conteneur Scaleway | certificat TLS émis, `https://mezieres-lez-clery.fr/` rend TAV |
| H0+35 | `https://mezieres-lez-clery.fr/service-worker.js` rend le **relais**, `sw.js` celui de TAV | en-têtes `Cache-Control: no-cache` sur les deux |
| H0+40 | **Notification de test** depuis la console de Mézières vers les téléphones de l’équipe, **abonnés sur MAT avant J** et non réabonnés | reçue sur Android **et** iPhone installé ; le clic ouvre TAV |
| H0+45 | Ouverture de l’app installée (MAT) sur ces mêmes téléphones | TAV s’affiche après un rechargement au plus ; l’abonnement est toujours actif (pas de nouvelle demande d’autorisation) |
| H0+60 | Signalement d’essai, question à MEL, consultation d’une actu migrée avec photo | e-mail reçu par la mairie, réponse de MEL, photo servie depuis S3 |
| H0+90 | Annonce aux habitants (notification + actu) | — |

## 5. J+1 → J+30 : surveiller, puis éteindre MAT

- **Garder MAT allumé 30 jours** (backend Render et Redis) : webhook Trello pour les demandes en cours (§1.2), et anciens téléphones qui n’ont pas encore relu le relais et appellent encore l’ancien backend.
- Chaque jour : mail de supervision de TAV (décision 0028), taux d’échec des envois push (un pic de 404/410 = abonnements perdus à la bascule), anomalies.
- À J+7 : comparer le nombre d’abonnements actifs à celui importé. Une perte supérieure à 10 % = enquête avant de poursuivre.
- À J+30 : dernière carte Trello close ou reprise à la main ; export final de MAT archivé ; arrêt du backend de MAT. Le dépôt MAT reste tel quel (lecture seule).

## 6. Retour arrière (possible jusqu’à J+7)

**Déclencheurs** : notification de test non reçue sur un téléphone abonné avant J ; rapport de migration inégal ; écran blanc ou boucle de rechargement sur une app installée ; certificat TLS non émis sous 30 min.

**Procédure** (≈ 10 min, TTL à 300 s) :

1. Remettre l’enregistrement DNS de `mezieres-lez-clery.fr` vers GitHub Pages (valeurs notées avant J, ici : _à relever à J-30_).
2. Rien à changer dans MAT : son dépôt, sa configuration Pages et son backend n’ont pas bougé. Au prochain chargement, l’`index.html` de MAT réinscrit `./service-worker.js` (son vrai script, qui remplace le relais) ; la registration, donc l’abonnement push, est conservée.
3. Lever le gel des publications de MAT.
4. Ce que TAV a reçu pendant la fenêtre (signalements, idées, questions) est **exporté et transmis à la mairie** par e-mail : rien n’est réinjecté automatiquement dans MAT.
5. Retirer le domaine de la plateforme (`DELETE FROM domaine WHERE hote = 'mezieres-lez-clery.fr'`, en super-admin) pour qu’une seconde tentative reparte propre.

**Répétition** (critère de T22) : à J-14, sur le domaine d’essai, avec un téléphone abonné sur une copie de MAT servie à ce domaine : aller, notification, retour, notification encore reçue. Durées et écarts notés ici.

| Répétition | Date | Aller | Retour | Notification après retour | Écarts |
| --- | --- | --- | --- | --- | --- |
| 1 | | | | | |
