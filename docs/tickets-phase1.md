# Tickets de la phase 1 (pilote) — proposition, non créés

Ordre d’exécution ; « ← » indique les dépendances. Chaque critère est vérifiable par un test automatisé ou une recette nommée.

## Lot 0 — Socle et cloisonnement (bloquant)

**T01 Socle du dépôt et CI minimale** (BT-09)
- `npm ci && npm test` passe sur Node 22 sans service externe.
- La CI démarre un PostgreSQL 16 en conteneur de service et applique les migrations.
- Le contrôle « aucun secret » (gitleaks ou équivalent) bloque une PR qui contient une clé.
- Le contrôle d’apostrophe refuse `'` dans les libellés (fichiers `i18n`/gabarits).
- `.env.example` liste toutes les variables, sans valeur secrète.

**T02 Tests de cloisonnement, écrits avant le schéma** (BT-02, BT-09) ← T01
- Jeu de données : 2 territoires, 3 communes fictives, 1 ligne par table métier et par commune.
- Pour chaque table : un admin de A lit 0 ligne de B et modifie 0 ligne de B (SELECT, UPDATE, DELETE).
- Un INSERT avec `commune_id` de B dans un contexte A est refusé.
- Sans contexte, toute table métier renvoie 0 ligne.
- Une table ajoutée sans politique RLS fait échouer la suite (contrôle sur `pg_class.relrowsecurity`).
- Les tests tournent avec le rôle `tav_app`, jamais avec le propriétaire.

**T03 Schéma, migrations et rôles** (BT-01, BT-02) ← T02
- Les migrations rendent T02 vert.
- `tav_app` n’a ni `BYPASSRLS` ni la propriété d’une table (test).
- Toute FK vers une donnée communale est composite `(id, commune_id)` (contrôle sur le catalogue).
- Les migrations s’appliquent deux fois sans erreur (idempotence du lanceur).

**T04 `withContext` et contrôle d’accès des routes** (BT-02) ← T03
- Aucune requête SQL hors `withContext` (contrôle statique en CI).
- Le contexte ne fuit pas entre deux requêtes successives d’un même client du pool (test).
- Tests d’API par rôle : chaque route admin renvoie 403 au rôle non autorisé et 404 pour une ressource d’une autre commune.

## Lot 1 — Plateforme

**T05 Résolution par adresse, coquille et manifest par commune** (BT-10, BF-21) ← T04
- Un Host ou un chemin inconnu renvoie 404 sans donnée.
- La commune est reconnue par son domaine propre comme par son chemin (`/rozieres-en-beauce/`) sur une adresse partagée.
- Le manifest porte le nom, l’icône et la couleur de la commune ; sa portée (`scope`) est celle de l’adresse.
- Deux communes sur la même adresse partagée s’installent comme deux applications distinctes, avec des abonnements push distincts (E2E).
- Le proxy TLS ne délivre un certificat qu’aux domaines présents en base (test de l’endpoint `ask`).

**T06 Import du référentiel EPCI** (BF-01, BT-03) ← T03
- À partir d’un SIREN, les communes sont créées avec INSEE, codes postaux, population et coordonnées (geo.api.gouv.fr, réponse enregistrée en fixture).
- Un second import ne crée aucun doublon et met à jour les données officielles.
- Les données officielles ne sont modifiables par aucun rôle admin communal (test d’API).

**T07 Connexion par lien e-mail** (sécurité, décision 0006) ← T04
- Lien valable 15 min, à usage unique, sur son seul domaine (trois tests).
- Réponse identique pour un e-mail connu ou inconnu.
- Au-delà de 5 demandes par heure et par adresse : 429.
- Cookie de session `HttpOnly`, `Secure`, `SameSite=Lax` ; déconnexion révoque la session.

**T08 Console du territoire** (BF-01, BF-02, BF-03) ← T06, T07
- L’admin du territoire active une commune et invite 2 admins (e-mails reçus en recette).
- Il publie dans le canal « Territoire », visible dans toutes les communes ou une sélection.
- Toute intervention dans un espace communal crée une ligne `journal_admin` avec `intervention = true`.
- Il ne peut ni publier dans le fil d’une commune, ni imposer une publication sur l’accueil d’une commune, ni créer de super-admin.

## Lot 2 — Espace communal

**T09 Identité de la commune** (BF-20) ← T08, T11
- Le choix d’une couleur se fait dans la palette fermée ; aucune saisie libre.
- Chaque couleur de la palette passe AA (texte et grands textes) en clair et en sombre (test CI).
- Logo, photo et nom apparaissent dans la PWA et le manifest sans redéploiement.

**T10 Fiche commune et préremplissage** (BF-13, BF-30, BF-60) ← T06
- À l’activation, horaires (Annuaire de l’administration), élus (RNE), coordonnées, zone PLU sont préremplis (fixtures).
- Chaque donnée préremplie affiche sa source et son état « à vérifier » jusqu’à validation.
- Une source indisponible n’empêche pas l’activation et est nommée dans la console.

**T11 Fichiers** (BT-05) ← T04
- Envoi par URL présignée (5 min), clé sous `t/{siren}/c/{insee}/`.
- Un fichier de plus de la taille maximale ou d’un type refusé est supprimé et refusé.
- Une photo de signalement n’est lisible que par URL présignée.
- Compression côté client : une photo de 8 Mo part à moins de 1 Mo (E2E).

**T12 Accueil 3 × 3 et modules** (BF-26, BF-16, BF-45) ← T05, T09
- Grille par défaut identique dans les deux communes fictives.
- L’admin réordonne, masque, ajoute une tuile ; l’habitant voit le changement au rechargement.
- Pied de page : plan du site, mentions légales, RGPD, déclaration d’accessibilité, sur mobile et au-delà de 1024 px.
- Audit axe sans violation ; texte ≥ 16 px et cibles ≥ 44 px mesurés sur le rendu.

**T23 Version desktop complète** (BF-40, avancée au pilote pour Rozières-en-Beauce) ← T12, T13
- Au-delà de 1024 px, mise en page dédiée de la même application (pas un second site) : accueil, actualités, agenda, fiche mairie, signalement, pied de page.
- Parité des écrans du pilote entre mobile et desktop (liste contrôlée en E2E).
- Contraste, cibles, texte ≥ 16 px et repères mesurés aux deux largeurs.
- Écart de hauteur entre colonnes plafonné (leçon ADR-0049 de MAT).

**T13 Actualités, agenda, notifications** (BF-10, BF-06) ← T08, T11
- L’admin publie, programme et archive ; l’habitant ne voit que le publié de sa commune et du territoire ciblé.
- L’onglet « Terres du Val de Loire » est distinct de « Ma commune » ; le bandeau suit le choix de la mairie.
- Abonnements séparés « Ma commune » / « Mon territoire » ; une notification de A n’atteint aucun abonné de B.
- Import iCal en lecture : les événements apparaissent, non modifiables.
- Un abonnement en 404/410 passe `echec_le` sans être supprimé.

**T14 Signalements** (BF-11, BF-17, BF-54) ← T11, T13
- L’habitant signale sans compte (catégorie, photo, position, contact facultatif).
- Les destinataires de la catégorie reçoivent un e-mail à chaque nouveau signalement.
- Changement de statut ou réponse ⇒ notification à l’habitant ; la note interne n’est jamais envoyée.
- Le jeton de suivi d’une commune est refusé sur le domaine d’une autre.

**T24 Signaler partout sur le territoire** (décision 0056) ← T14, T06
- Le formulaire affiche « Signalement pour : *commune* — Changer », la commune de l’adresse par défaut ; le GPS détecte la commune du point par le serveur (`geo.api.gouv.fr`, fixture) ; sans position ou API en panne, choix dans la liste des communes du territoire, jamais de commune devinée.
- Point hors du territoire, ou commune ni `active` ni `en_arrivee` : refus qui nomme la commune et renvoie vers sa mairie ; rien n’est écrit.
- Changer de commune recharge ses catégories ; même libellé ⇒ sélection reprise, sinon sélection retirée et annoncée (`aria-live`).
- `app.signaler_dans_le_territoire()` écrit dans la commune cible avec `commune_origine_id` ; tests de cloisonnement : refus vers un autre territoire, vers une commune non servie, avec une catégorie inactive ou d’une autre commune, hors contexte public ; la mairie d’origine ne voit pas le signalement, la cible le voit.
- Photo rangée sous la clé de la commune cible ; changer de commune après l’envoi redemande l’envoi.
- E-mail aux destinataires de la cible ; console de la cible : « envoyé depuis l’application de *X* » ; statistiques : signalements venus d’une autre commune.
- Jeton reconnu sur l’adresse de la cible et de l’origine, refusé ailleurs ; statut ou réponse ⇒ push sur l’abonnement d’origine ; la note interne n’est jamais envoyée.
- « Mes signalements » nomme la commune de chacun. E2E mobile et bureau : clavier, axe, texte ≥ 12 px, cibles ≥ 24 px, réseau externe coupé.

**T25 Transmettre un signalement à l’intercommunalité** (décision 0056) ← T14, T08
- Console de l’intercommunalité : une adresse e-mail « Signalements transmis par les mairies », saisie une fois, validée ; vide ⇒ dans la console de la mairie, le bouton est grisé et dit pourquoi (« L’intercommunalité n’a pas indiqué d’adresse »).
- Console de la mairie, fiche d’un signalement : bouton « Transmettre à *nom de l’intercommunalité* », avec confirmation et un message facultatif de la mairie.
- L’e-mail porte la commune, la catégorie, la description, la date, la position (coordonnées et lien vers une carte) et la photo **en pièce jointe** (pas de lien présigné : 5 min ne suffisent pas, et aucun lien durable vers un média privé) ; il ne porte **ni le contact de l’habitant ni son jeton** (la mairie reste l’interlocutrice ; test).
- Envoi réussi ⇒ événement « transmis » (date, adresse, admin) en base, statut `en_cours`, ligne `journal_admin` ; envoi en échec ⇒ rien n’est marqué, l’erreur est affichée et le bouton reste disponible (une transmission qu’on croit faite et qui ne l’est pas ne se voit pas).
- L’habitant reçoit une réponse publique type, modifiable avant envoi : « Votre signalement relève de *nom de l’intercommunalité* : nous le lui avons transmis. » ⇒ push, comme toute réponse.
- La fiche affiche « Transmis le … à … » ; une seconde transmission demande une confirmation explicite. Filtre « Transmis » dans la liste.
- Cloisonnement : une mairie ne transmet que ses signalements, vers l’adresse de **son** territoire seulement ; l’intercommunalité ne lit aucun signalement (RLS inchangée, test).
- Mentions RGPD : l’intercommunalité est nommée parmi les destinataires possibles.

## Lot 3 — Données automatiques et MEL

**T15 Météo, alertes, eau** (BF-30, BF-32, BF-34) ← T10
- Vigilance, crues et risques interrogés par INSEE ou département (fixtures) ; cache par commune.
- VigiEau au point de la mairie ; plusieurs zones ⇒ mention vers vigieau.gouv.fr.
- Une source en panne affiche « indisponible », jamais une valeur par défaut.

**T16 Déchetteries** (BF-07) ← T08
- La comcom gère sites, horaires été/hiver, déchets, fermetures.
- La tuile affiche d’abord le site le plus proche de la mairie, « ouverte » / « fermée » calculé à l’heure de Paris (tests aux bascules et en fermeture exceptionnelle).

**T17 Urbanisme** (BF-28, BF-33) ← T10
- Zone issue du Géoportail de l’Urbanisme au point demandé (fixture).
- Lien vers le document officiel et contact mairie affichés ; commune sans PLU ⇒ message dédié.
- Seul le super-admin modifie `plu_regle` (test RLS).

**T18 MEL multi-communes** (BF-55, décision 0008) ← T10, T13
- Ordre FAQ commune → territoire → plateforme → arbre → cache → Mistral (tests sans réseau).
- Les règles nationales de MAT sont reprises en FAQ plateforme, avec leurs tests.
- Mail quotidien aux admins seulement s’il y a eu des questions ; « Corriger » crée l’entrée de FAQ, utilisée le lendemain.
- Budget Mistral atteint ⇒ MEL répond par FAQ et arbre seulement.
- Questions purgées à 30 jours.

## Lot 4 — Exploitation et arrivée

**T19 Supervision** (BF-50, BF-51, BF-52) ← T18
- Mail quotidien au super-admin : erreurs, disponibilité, tests, coût Mistral et base face au budget, usage par commune, signalements de plus de 7 jours.
- Alerte immédiate : service en panne, Mistral à 80 %, base proche de sa limite.
- Bouton d’anomalie : commune, page et capture jointes.

**T20 Formulaire d’arrivée** (BF-61, BF-62) ← T09, T10, T12, T14
- Parcours complet en moins d’une heure sur la commune fictive (recette chronométrée).
- Chaque étape est enregistrée et reprise ; la commune ne passe « active » qu’étapes obligatoires faites.
- Kit de lancement généré : QR code de l’adresse, affiche, article.

**T21 Environnements, sauvegardes, E2E** (BT-06, BT-08, BT-09) ← T01…T20
- `develop` déploie la recette (Render, région Francfort, offre gratuite), `main` la production, bloquée si un test échoue.
- La recette ne contient que des données fictives : un contrôle refuse tout import de données réelles en recette.
- Le passage d’hébergeur ne demande que des variables d’environnement (procédure écrite, testée par un second déploiement local avec Docker).
- Parcours E2E sur deux communes fictives, réseau externe coupé.
- Sauvegarde quotidienne vérifiée ; restauration testée en recette (procédure écrite).

**T22 Bascule de Mézières** ← T21, recette validée, fonctions propres à MAT reprises en modules optionnels
- Inventaire des fonctions de MAT signé : chacune reprise, ou abandonnée par décision écrite (abandonnés : Facebook, jeu, atelier fichiers). Proposition à signer : `docs/inventaire-mat.md`.
- Script de migration des contenus de MAT (actus, FAQ, arbre, catégories), exécuté sur une copie.
- `mezieres-lez-clery.fr` servi par la plateforme avec les clés VAPID de MAT : un abonnement existant reçoit une notification de test.
- Plan de retour arrière écrit et répété. Plan de bascule : `docs/bascule-mezieres.md`.

## Lot 5 — Mutualisation du territoire (décision 0057)

**T26 Services intercommunaux** ← T08, T13
- Console de l’intercommunalité, onglet « Services » : fiche par service (nom, catégorie — petite enfance, jeunesse, emploi et démarches, culture, sport, social, autre —, description, un ou plusieurs lieux dont « itinérant », téléphone, e-mail, page web, horaires facultatifs), toutes les communes ou une sélection ; brouillon, publiée, archivée ; journalisé.
- Un horaire saisi affiche sa date de mise à jour ; sans horaire, la fiche renvoie au contact et à la page du service, sans « horaires inconnus » inventés.
- Habitant : écran « Services du territoire », par catégorie, avec le lieu et la distance depuis la mairie quand le lieu a des coordonnées ; présent au plan du site, en mobile et au bureau.
- Une fiche est lue par une fonction d’entrée (contexte public, territoire de l’adresse, ciblage de la commune) ; une commune non ciblée ne la voit pas (test).
- MEL : une fiche publiée répond par la FAQ du territoire (entrée liée, mise à jour et désactivée avec la fiche).
- E2E : clavier, axe, texte ≥ 12 px, cibles ≥ 24 px, réseau externe coupé.

**T27 Marchés du territoire** ← T08, T13
- Console de la mairie, onglet « Marchés » : nom, lieu, coordonnées facultatives, jours de la semaine, heure de début et de fin, période (toute l’année ou du … au …), annulation ponctuelle d’une date avec motif ; journalisé.
- Habitant : écran « Marchés » à deux onglets comme l’agenda (« Ma commune », « Territoire »), regroupés en « Aujourd’hui », « Demain », « Cette semaine » ; commune d’origine et distance ; filtre « Autour de nous » au rayon de la mairie, avec l’absence nommée des marchés sans distance (décision 0054).
- Jours calculés en dates de calendrier à l’heure de Paris (tests aux changements d’heure, en fin de période, sur une date annulée) ; un marché annulé ce jour-là s’affiche « annulé », il ne disparaît pas.
- Lecture inter-communes par `app.marches_territoire()` (contexte public, communes servies du territoire) ; une commune d’un autre territoire n’apparaît jamais (test).
- E2E : clavier, axe, texte ≥ 12 px, cibles ≥ 24 px, réseau externe coupé.

**T28 FAQ de MEL partagée, validée par l’intercommunalité** ← T18, T08
- Console de la mairie, FAQ : « Proposer au territoire » sur une entrée de la commune, avec un commentaire facultatif ; l’état s’affiche (proposée, validée, refusée avec motif). L’entrée locale reste active pendant ce temps.
- Console de l’intercommunalité, onglet « MEL » : propositions à traiter, avec la commune d’origine et la liste des communes qui ont déjà leur propre réponse à la même question (mêmes mots porteurs) ; valider (texte modifiable, `{commune}` pour le nom), refuser (motif obligatoire) ; journalisé.
- Validée ⇒ entrée du territoire (`commune_id` nul), qui répond dès la question suivante dans toute commune sans réponse propre ; la commune d’origine se voit proposer de désactiver sa copie locale (jamais d’office).
- L’intercommunalité saisit, modifie et désactive aussi des entrées du territoire directement (la RLS le permet déjà ; test qu’une mairie ne le peut pas).
- Suggestions : les entrées de commune proches présentes dans au moins deux communes sont signalées à l’intercommunalité comme candidates au partage.
- L’intercommunalité ne lit aucune question d’habitant (journal `mel_question`) : test de cloisonnement.
- Tests sans réseau : ordre de réponse inchangé (commune → territoire → plateforme), remplacement de `{commune}`, refus sans motif rejeté.

**T29 Carburants autour de la mairie ou autour de moi** (BF-31, décision 0058) ← T10, T19
- Tâche horaire (verrou PostgreSQL) : lecture du flux instantané v2, départements des territoires seulement, prix **par carburant avec sa date** en base ; fixtures tirées du vrai flux, sans champ d’enseigne ; flux en panne ⇒ derniers prix gardés et datés, supervision alertée.
- Par défaut, stations dans le rayon de la mairie (le même que l’agenda, un seul réglage, libellé « agenda et carburants » dans la console), triées par distance ; « Autour de moi » envoie une position arrondie à deux décimales, jamais enregistrée ni journalisée (test : aucune table ni journal ne contient de coordonnées d’habitant) ; refus ou panne ⇒ retour à la mairie, annoncé.
- Chaque station affiche sa distance « à vol d’oiseau », en km à une décimale ; sans coordonnées, pas de distance et l’absence est nommée.
- Choix du carburant mémorisé sur l’appareil ; tri par prix ou par distance ; relevé le plus récent seul, âge en jours de calendrier écrit en toutes lettres, carburant écarté nommé (tests repris de MAT : deux dates différentes dans une station, relevé d’hier 23 h, changement d’heure).
- Nom « Station — adresse, ville » par défaut ; l’intercommunalité nomme une station par son identifiant dans sa console, l’adresse de la source affichée à côté ; une mairie ne le peut pas (test RLS).
- Hors ligne : derniers prix du cache, avec leur date.
- Tuile « Carburants » en option, au plan du site ; E2E mobile et bureau : clavier, axe, texte ≥ 12 px, cibles ≥ 24 px, contraste des cinq rendus de couleur, réseau externe coupé.

**T31 Entreprises et associations, publiées sans relecture** (BF-27, décision 0068) ← T10, T18, T19
- Associations : page du site communal trouvée seule à partir de l’adresse du site (titre, intertitre ou adresse contenant « association » / « vie associative »), adresse modifiable dans la console sans obligation ; lecture par `lib/scan-site.js` (mêmes garde-fous SSRF, aucune IA) ; une association = intertitre h2-h4, élément de liste ou ligne de tableau, avec téléphone, e-mail et site relevés dans son bloc seulement ; publiée avec la source et la date de lecture ; relue chaque semaine.
- Entreprises : API Recherche d’entreprises par code INSEE lu en base, établissements actifs et diffusables de la commune ; liste de codes NAF retenus et écartés (SCI, 64.20Z, 68, finance) écrite dans le code et testée ; enseigne sinon dénomination, activité en clair, adresse, source et date ; aucun nom de gérant.
- « C’est mon entreprise / mon association » et « Mon association n’y est pas » : SIRET ou n° RNA, puis code à 6 chiffres (décision 0061) envoyé à l’adresse déjà vérifiée ou portée par la fiche, sinon à l’adresse saisie (révision du 13 décembre 2026 : SIRET et RNA sont publics) ; complément affiché « Complété par… » ; retrait immédiat mais **réversible** (masque que la mairie lève) ; la mairie en est informée par un mail quotidien, sans rien à valider.
- Console de la mairie : « Masquer » avec motif, seul geste, facultatif ; une fiche masquée le reste aux imports suivants (test).
- Source en panne ⇒ rien retiré, état et supervision ; page lue sans aucune association reconnue = échec, jamais « 0 » ; perte de plus de la moitié des fiches en un import ⇒ non appliquée, anomalie signalée (tests sur pages enregistrées).
- Sans page associative : aucune association importée du RNA ; l’écran le dit et propose « Mon association n’y est pas ».
- MEL lit la même table (fin de la double source de MAT) ; tables avec RLS forcée et test « A ne voit ni ne modifie B ».
- Recette avant ouverture de la tuile : cinq sites communaux réels de structures différentes, réponses réelles de l’API Sirene.
- Tuile en option, au plan du site ; E2E mobile et bureau : clavier, axe, texte ≥ 12 px, cibles ≥ 24 px, réseau externe coupé.

**T32 Conseil municipal : trombinoscope et commissions** (décision 0070) ← T10, T11, T12
- Élus en base (prénom, nom, fonction, délégation, photo), ordre maire → adjoints → délégués → conseillers ; liste de départ proposée depuis le RNE, ajoutée à la demande.
- Photo seulement avec l’accord de l’élu, exigé par la base ; portrait + vignette 360 px tirée dans le navigateur ; photo retirée = fichiers effacés.
- Commissions et représentations (rôles : présidence, titulaire, suppléance, délégation, référent, membre), affichées dans la fiche de l’élu.
- Pas d’âge, de profession, de mandats ni de hameau.
- RLS forcée, FK composites, test « A ne voit ni ne modifie B » ; E2E mobile et bureau (noms accessibles, fiche au clavier, plan du site).

**T33 « Autour de moi » partout et bandeau « Vous êtes à … »** (décision 0075) ← T16, T26, T27, T29, T30
- Écrans Déchets, Marchés (onglet Territoire), Événements et Services du territoire : bouton « 📍 Autour de moi » sous « Où chercher », mêmes règles que les carburants (position arrondie à deux décimales, dans le corps d’un `POST`, jamais enregistrée ni journalisée, limite de débit) ; refus ou panne ⇒ mode mairie annoncé ; limites nommées à l’écran (sites hors territoire inconnus, lieu sans coordonnées compté).
- Position gardée en mémoire de la page seulement (10 min au plus), réutilisée d’un écran à l’autre ; un rechargement l’efface.
- `POST api/autour` : commune du point par `geo.api.gouv.fr` (comme T24), puis une ligne par service présent (prochains départs, marché du jour, déchetterie la plus proche, station la moins chère avec sa date) ; une donnée absente omet la ligne, aucune ligne ⇒ pas de bandeau.
- Bandeau « Vous êtes à … » sur l’accueil, mobile et bureau, seulement si la commune du point n’est pas celle de l’adresse ; lien vers l’application de cette commune si elle est servie et du même territoire ; fermeture jusqu’à la prochaine position.
- Aucune table ni aucun journal ne reçoit la position (test catalogue et journaux) ; une commune d’un autre territoire n’apparaît jamais (test).
- E2E mobile et bureau : position injectée, refus, réutilisation, clavier, axe, texte ≥ 12 px, cibles ≥ 24 px, réseau externe coupé.

## Dépendances

```
T01 → T02 → T03 → T04 ─┬→ T05 ─────────────┐
                       ├→ T07 ─┐           │
          T03 → T06 ───┼───────┴→ T08 ─┬→ T09 → T12 → T23 → T20 → T21 → T22
                       ├→ T11 ─────────┤   T13 → T14 ┘ → T24, T25
                       └→ T10 → T15, T17, T18 → T19
                                  T08 → T16
                                  T08, T13 → T26, T27 ; T18 → T28
                                  T10, T19 → T29
                                  T10, T18, T19 → T31
                                  T10, T11, T12 → T32
                                  T16, T26, T27, T29, T30 → T33
```
