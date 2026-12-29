# 0053 — Production chez Scaleway, tout en un : environ 30 € HT par mois

- **Statut** : accepté pour l’hébergeur (porteur, 7 décembre 2026) ; les points marqués « à confirmer » se vérifient avant T21.
- **Contexte** : le risque R6 (coût de la production non chiffré, budget de 2 500 €/an) et la question ouverte n° 1 (hébergeur et fournisseur d’e-mails). Le porteur veut une production **100 % française**. Les prix ci-dessous sont des tarifs publics relevés le 7 décembre 2026, **hors taxes**. Scaleway a relevé certains tarifs au 1ᵉʳ juin 2026 et en annonce une nouvelle hausse au 1ᵉʳ janvier 2027, d’où la marge prévue plus bas.

## Décision

Tout chez **Scaleway** (Iliad, région Paris, non soumis au Cloud Act) : une seule console, une seule facture.

| Brique | Produit Scaleway | Dimensionnement | Coût mensuel HT |
| --- | --- | --- | --- |
| Application | Serverless Containers, **au moins une instance toujours active** | 0,5 vCPU, 1 Go | ≈ 13,40 € |
| Base | Managed Database PostgreSQL 16, DB-DEV-S | 2 vCPU, 2 Go, 10 Go de disque, sauvegardes | ≈ 12,70 € |
| Fichiers | Object Storage Multi-AZ | 10 Go ; 75 Go de sortie offerts | < 1 € |
| Image Docker | Container Registry privé | ≈ 0,3 Go | < 0,10 € |
| E-mails | Transactional Email (TEM), en SMTP | 300 offerts, puis 0,25 € les 1 000 | 0 à 1 € |
| IA (MEL) | API Mistral (hors Scaleway, française) | budget plafonné par `MISTRAL_BUDGET_MENSUEL_EUR` | 1 à 5 € |
| **Total** | | | **≈ 28 à 33 € HT** |

Soit **≈ 340 à 400 € HT par an** (≈ 410 à 480 € TTC). Avec une marge de 30 % pour les hausses annoncées et la montée à 25 communes, on reste sous **≈ 650 € TTC par an**, abonnement Mistral de développement compris.

### Détail du calcul

- **Conteneur.** Il ne peut **pas** s’endormir : les tâches planifiées tournent dans le processus (décision 0010 : publications chaque minute, supervision toutes les 5 minutes, tâches quotidiennes). On fixe donc le nombre minimal d’instances à 1. Sur un mois de 2 628 000 s, la mémoire coûte (2 628 000 − 400 000 offerts) × 0,10 € / 100 000 ≈ 2,23 €, et le processeur coûte (0,5 × 2 628 000 − 200 000 offerts) × 1 € / 100 000 ≈ 11,14 €. Le réseau entrant et sortant est gratuit, et le certificat TLS de chaque domaine est fourni (Let’s Encrypt, renouvelé automatiquement).
- **Base.** Le nœud principal coûte 0,0156 €/h, soit ≈ 11,40 €/mois. On ajoute 10 Go de disque à 0,0993 €/Go (≈ 1 €) et les sauvegardes à 0,03 €/Go (≈ 0,30 €).
- **Fichiers.** Le stockage revient à ≈ 0,0146 €/Go/mois ; au-delà de 75 Go offerts, la sortie coûte 0,01 €/Go. Les photos sont compressées dans le navigateur avant l’envoi (décision 0007).

### Écartés

- **Instance DEV1-S** (≈ 6,55 € + 2,92 € d’IPv4, soit ≈ 9,50 €/mois) : 4 € de moins par mois, mais il faudrait administrer le système, le proxy TLS et les mises à jour. Or il n’y a pas de second développeur (R2).
- **Brevo** : gratuit jusqu’à 300 e-mails par jour, et français. Mais TEM suffit au volume prévu (voir plus bas) et garde tout chez un seul fournisseur. Brevo reste le repli, sans changer de code (`SMTP_URL`).
- **Redis** : facultatif (décision 0009), non pris.
- **Haute disponibilité de la base** (+0,0136 €/h, ≈ 10 €/mois) : non prise pour le pilote, à réexaminer à 25 communes.

## E-mails : le volume prévu

La plateforme n’envoie un e-mail que dans six cas :

| Cas | Volume |
| --- | --- |
| Signalement ou idée d’un habitant | un e-mail aux destinataires, ou un résumé par jour et par destinataire s’il y a du nouveau (décision 0090) |
| Lien de connexion d’un admin | un par connexion |
| Invitation d’un admin | une par invitation |
| Correction de MEL | au plus un par jour et par commune, s’il y a des questions à vérifier |
| Rapport de supervision | un par jour |
| Alerte de supervision | une seule fois par incident |

Il n’existe **pas** de formulaire « demande de contact » dans TAV pour l’instant. Dans MAT, une demande partait par e-mail au secrétariat ; si on la reprend, il faudra compter un e-mail par demande.

**Estimation :**
- **Pilote (3 communes)** : ≈ 300 e-mails par mois, dans la gratuité.
- **25 communes** : ≈ 2 000 à 3 000 e-mails par mois, soit **< 1 €**.
- Même à 10 000 e-mails par mois, cela fait 2,45 €.

## Mistral : ordre de grandeur

- **Prix de Mistral Small** : 0,10 $ par million de jetons en entrée, 0,30 $ en sortie (page officielle ; à confirmer en euros).
- **Coût d’une question** : une question qui arrive jusqu’à l’IA porte ≈ 3 000 jetons de contexte (fiche, FAQ, informations du territoire) et ≈ 400 jetons de réponse (`max_tokens`). Elle coûte donc ≈ 0,04 centime, soit **≈ 0,40 € les 1 000 questions**.
- **Questions filtrées en amont** : la FAQ, l’arbre et le cache répondent avant l’IA (décision 0008), et ces réponses ne coûtent rien.
- **Hypothèse du porteur** : 2 centimes pour 1 000 habitants, avec ≈ 50 000 habitants sur la CCTVL (à vérifier), soit ≈ 1 €/mois. Cela correspond à ≈ 2 500 questions par mois envoyées à Mistral, un ordre de grandeur plausible.
- **Plafond conseillé** : régler `MISTRAL_BUDGET_MENSUEL_EUR` sur **5 €**. La supervision alerte à 80 %, et au-delà MEL répond sans IA. Avec un modèle plus gros (Medium), le coût est multiplié par environ 5 : le plafond protège.

**Abonnements de développement** :
- **Le Chat Pro** : ≈ 15 €/mois par personne.
- **Team** : ≈ 25 €/mois par utilisateur, deux au minimum.
- Ils ne sont **pas nécessaires** au fonctionnement : la production n’utilise que l’API, payée à l’usage. Un abonnement Pro sert seulement à tester les réponses ou à utiliser l’agent de code de Mistral. On en compte **un** (≈ 180 €/an).

## Météo : Open-Meteo gardé, Météo-France pour la vigilance

**Vigilance.** Elle vient **déjà** de Météo-France (flux DPVigilance, décision 0024). C’est gratuit : depuis le 1ᵉʳ janvier 2024, les données publiques de Météo-France sont gratuites. Il faut un compte sur le portail API, une souscription et un jeton (`METEOFRANCE_VIGILANCE_URL`, `METEOFRANCE_API_TOKEN`).

**Prévisions : on reste sur Open-Meteo, pour trois raisons.**
1. **Aucun gain de qualité.** Pour la France, Open-Meteo sert les modèles **AROME et ARPEGE de Météo-France**.
2. **Gros chantier.** Météo-France ne fournit pas de prévision au point en JSON : ses API AROME livrent des grilles (GRIB, GeoTIFF). Il faudrait les découper au point de chaque mairie et recalculer ce que MAT affiche.
3. **Repli déjà en place.** MET Norway reprend la main si Open-Meteo refuse (décision 0043).

**Conditions d’Open-Meteo.**
- **Volume** : l’offre gratuite est réservée à un usage **non commercial**, sans garantie, dans la limite de 10 000 appels par jour. Avec le cache de 30 minutes par commune, 25 communes font ≈ 1 200 appels par jour.
- **Quota en production** : les 429 de la recette venaient de l’IP partagée de Render, et une IP Scaleway n’a pas ce problème.
- **Usage non commercial** : retenu par le porteur (7 décembre 2026) — la plateforme ne vend rien, sans publicité, ≈ 1 200 appels/jour sous le plafond de 10 000. Offre gratuite, sans clé. Si Open-Meteo le contestait ou si le volume dépassait le plafond : MET Norway en source principale (gratuit, déjà branché), ou clé payante (`OPEN_METEO_API_KEY`, ≈ 30 €/mois).
- **Attribution CC BY 4.0** : exigée par Open-Meteo, elle est **déjà affichée** sous la fenêtre météo (« Open-Meteo (CC BY 4.0) », `public/meteo-mat.js`). À ne pas retirer.

## Capacité : jusqu’où tient cette architecture

Estimation sur le code (19 décembre 2026), **pas un test de charge** : la recette Render gratuite ne représente pas la production, la mesure se fera sur Scaleway avant le lancement (T21).

**Ce qui grossit avec le nombre d’habitants, et ce qui ne grossit pas :**
- **Ne grossit pas** : la météo, la vigilance et les autres sources automatiques sont mises en cache **par commune**, pas par habitant (décision 0024) — ≈ 1 200 appels par jour à Open-Meteo pour 25 communes, qu’il y ait 100 ou 50 000 habitants. Les fichiers de l’application sont gardés par le service worker sur le téléphone.
- **Grossit** : les appels à l’API (accueil, écrans), l’envoi des notifications push, les photos stockées, les questions à MEL.

**Le moment le plus chargé** est la minute qui suit une notification : beaucoup d’habitants ouvrent l’application en même temps. Exemple pour la CCTVL entière (≈ 50 000 habitants) : 20 % d’installations, soit 10 000 abonnés ; un tiers ouvre dans les 10 minutes, avec ≈ 5 appels à l’API chacun ; cela fait ≈ 17 000 appels en 10 minutes, soit **≈ 30 par seconde en moyenne et ≈ 100 au pic**.

| Brique | Ce qu’elle tient (estimé) | Marge à 50 000 habitants |
| --- | --- | --- |
| Conteneur 0,5 vCPU | ≈ 50 à 100 appels/s (une requête courte en base par appel) | suffisant ; le pic se lisse en quelques secondes |
| Base DB-DEV-S | plusieurs centaines de requêtes courtes/s ; 10 connexions par instance (valeur par défaut de `pg`) | large |
| Envoi push | lots de 10 en parallèle (`lib/push.js`) : ≈ 50 envois/s | 10 000 abonnés en ≈ 3 à 4 minutes |
| Stockage | 10 Go ≈ 30 000 photos compressées dans le navigateur | plusieurs années |
| Mistral, e-mails | proportionnels à l’usage, quelques euros | budget plafonné |

**Paliers :**
1. **Jusqu’à ≈ 50 000 habitants** (la CCTVL entière) : la configuration ci-dessus, sans rien changer.
2. **≈ 50 000 à 150 000 habitants** : autoriser le conteneur à se dupliquer pendant les pics (1 à 3 instances ; les tâches planifiées ne s’exécutent qu’une fois grâce au verrou PostgreSQL, décision 0010 ; les limites de débit sont en base, partagées, décision 0078 ; seuls les compteurs d’erreurs de la supervision restent par instance, décision 0028) et passer à 1 vCPU. Coût : ≈ 15 à 40 € de plus par mois, payés seulement pendant les pics. Passer la base à la taille au-dessus si la supervision le montre (alerte à 90 %).
3. **Au-delà** : on ne monte pas une seule installation plus haut. Chaque intercommunalité a déjà sa propre installation (décision 0073), qui se dimensionne séparément.

**Premier goulot attendu : l’envoi des notifications**, pas le serveur web. Au-delà de ≈ 20 000 abonnés sur une installation, un envoi dépasse 7 minutes ; il faudra alors augmenter la taille des lots ou les répartir entre instances.

## Ce qui reste hors de France, et pourquoi c’est accepté

- **Open-Meteo** (Suisse) et **MET Norway** (Norvège) : uniquement des coordonnées de mairies, aucune donnée personnelle.
- **Overpass** (OpenStreetMap, Allemagne) : idem.
- **GitHub** (code, CI, relevé des tests pour la supervision) : aucune donnée d’habitant n’y passe.
- **Notifications push** : elles passent forcément par Google, Apple ou Mozilla. Le contenu y est chiffré de bout en bout (Web Push), et on ne peut pas l’éviter.

## Conséquences

- **Variables de production** : `S3_ENDPOINT=https://s3.fr-par.scw.cloud`, `S3_REGION=fr-par`, `SMTP_URL` vers TEM, `TRUST_PROXY` = nombre de proxys (décision 0094), ainsi que `HEBERGEUR_NOM` et `HEBERGEUR_ADRESSE` pour les mentions légales. Aucun changement de code (image unique, décision 0004).
- **Domaines.** Chaque commune pointe son sous-domaine (CNAME) vers le conteneur. Si un enregistrement CAA existe, il doit autoriser Let’s Encrypt. ⚠️ Le **nombre maximal de domaines par conteneur** n’est pas publié : à confirmer auprès de Scaleway avant de dépasser quelques communes. En cas de plafond, on mettra un Load Balancer Scaleway devant (coût à chiffrer).
- **Délivrabilité.** TEM impose SPF, DKIM et DMARC sur le domaine d’envoi (R3).
- **Recette.** Elle reste sur Render (décision 0016), avec des données fictives.
- **Risque R6 refermé** : le budget de 2 500 €/an est respecté avec une large marge.

**À confirmer avant T21** :
1. Les tarifs Scaleway après la hausse du 1ᵉʳ janvier 2027.
2. Le plafond de domaines personnalisés par conteneur.
3. Le prix de Mistral Small en euros.
4. La population exacte de la CCTVL.

Sources : pages tarifaires Scaleway (Serverless, Managed Databases, Object Storage, Container Registry, TEM, Instances), mistral.ai/pricing, open-meteo.com/en/terms, annonce d’ouverture des données de Météo-France (ecologie.gouv.fr), brevo.com/fr/tarifs.
