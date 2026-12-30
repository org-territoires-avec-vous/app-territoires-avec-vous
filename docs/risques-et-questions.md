# Risques, décisions et questions ouvertes

## Décisions du 5 décembre 2026

| Sujet | Décision |
| --- | --- |
| Branche de conception | `conception` |
| Communes pilotes | Mézières-lez-Cléry, Meung-sur-Loire (grande commune, site existant), Rozières-en-Beauce (la plus petite, sans site) |
| RGPD | **Chaque commune** est responsable de traitement ; l’exploitant, sous-traitant, est **l’intercommunalité** (30 décembre 2026) |
| Desktop (BF-40) | **Complet au pilote** (ticket T23), pour que Rozières-en-Beauce ait un vrai site |
| Adresses | La plupart des communes gardent leur site et créent un **sous-domaine** (`app.commune.fr`) ; **Rozières-en-Beauce réserve son nom de domaine**. Domaine commun de la plateforme : reporté (`avecvous.fr` est pris). D’ici là, adresses provisoires, commune reconnue par le chemin (décision 0015) |
| Recette | Render gratuit, région Francfort, **données fictives uniquement** (décision 0016) |
| Hébergement de production | **Scaleway tout en un** (7 décembre 2026, décision 0053) : conteneur, PostgreSQL, S3, e-mails ; ≈ 30 € HT/mois |
| E-mails | SMTP standard ; **Scaleway Transactional Email** en production (décision 0053), Brevo en repli |
| Facebook | Publication automatique et webhook `#MAT` **abandonnés** ; bouton **« Partager sur Facebook »** dans la console (23 décembre 2026, décision 0086) |
| Fonctions propres à MAT | Bascule de Mézières **retardée** jusqu’à leur reprise en modules optionnels ; **jeu et atelier fichiers abandonnés pour l’instant** |
| Alertes de la comcom | **Aucune** pour l’instant : la comcom publie seulement dans sa rubrique « Terres du Val de Loire » ; à revoir plus tard |
| Ordre des lancements | Meung-sur-Loire et Rozières-en-Beauce **lancées ensemble** |
| Règles PLU | En base, saisies par le super-admin (décision 0013) |
| REMI (transports) | Repris par les **données ouvertes** (GTFS Rémi et SNCF), jamais par les fiches (décision 0062) ; info trafic SNCF (décision 0063) ; Rémi en temps réel : flux à trouver, puis `scripts/tester-flux-rt.js` |
| Second développeur | Arrive **après le projet**, pour la maintenance ; d’ici là, relecture de chaque PR par Claude |

## Risques

| # | Risque | Impact | Parade |
| --- | --- | --- | --- |
| R1 | Une politique RLS oubliée ou une FK simple entre communes | Fuite entre mairies | Tests T02 en premier, contrôle catalogue (RLS et FK composites), rôle sans contournement |
| R2 | **Aucun second développeur** identifié | Pas de relecture, blocage en cas d’absence, maintenance non assurée (exigence de continuité) | Relecture par Claude sur chaque PR en attendant ; recruter avant la fin du lot 0 ; documentation d’exploitation dès T21 |
| R3 | Délivrabilité des liens e-mail (filtres des mairies) | Admins bloqués | SPF/DKIM/DMARC, test sur les messageries des 3 mairies pilotes |
| R4 | Domaines choisis tard (ateliers) | Adresse provisoire diffusée par QR code, puis changée : installations et abonnements perdus | **Aucun lancement auprès des habitants sur une adresse provisoire** ; QR codes imprimés seulement avec l’adresse définitive |
| R5 | Qualité des référentiels (RNE, Annuaire) | Données fausses affichées | Statut « à vérifier » jusqu’à validation humaine |
| R6 | ~~Coût de la production non chiffré~~ chiffré (décision 0053) : ≈ 400 € HT/an hors marge | Budget de 2 500 €/an dépassé | Tarifs à revérifier après la hausse Scaleway du 1ᵉʳ janvier 2027 ; budget Mistral plafonné |
| R7 | Recette sur un hébergeur américain | Donnée réelle exposée hors UE | Données fictives uniquement, contrôle à l’import (T21) |
| R8 | Offres gratuites qui changent ou expirent (base de recette) | Recette perdue | Recette reconstructible par script (migrations + jeu fictif), jamais de saisie manuelle à conserver |
| R9 | Pilote allongé : desktop complet + reprise des fonctions de MAT | Retard, essoufflement des mairies pilotes | Meung et Rozières lancées sans attendre Mézières ; reprise des fonctions de MAT après le lancement des deux autres |
| R10 | MAT et la plateforme maintenus en parallèle plus longtemps | Double charge, correctifs à reporter | Gel fonctionnel de MAT (correctifs seulement) dès le lancement de Meung et Rozières |
| R11 | Rozières-en-Beauce : très petite équipe municipale | Formulaire d’arrivée non rempli, contenus vides | Préremplissage maximal, accompagnement par la comcom, contenu minimal défini (fiche, horaires, 10 FAQ) |
| R12 | Meung-sur-Loire : site existant et habitudes | Double saisie site + application | Import WordPress (BT-07) à avancer si besoin ; tuiles vers le site |
| R13 | Notifications sur iPhone : PWA installée requise | Seniors non notifiés | QR code et guide d’installation dans le kit de lancement |
| R14 | Bascule de Mézières (clés VAPID, adresse) | Perte des abonnés | Même domaine et mêmes clés, test sur copie, retour arrière |

## Questions encore ouvertes

1. ~~Hébergeur de production et fournisseur d’e-mails~~ : tranché (décision 0053). Restent à confirmer avant T21 : plafond de domaines par conteneur Scaleway, tarifs 2027. Open-Meteo : offre gratuite non commerciale retenue.
2. **Domaines** : sous-domaine de chaque commune à créer et nom de domaine de Rozières-en-Beauce à réserver, avant tout lancement auprès des habitants (R4) ; nom commun de la plateforme reporté.
3. ~~**Signalements relevant de l’intercommunalité**~~ : tranché (12 décembre 2026, décision 0056) : le signalement va à la mairie du lieu, qui le **transmet par e-mail** à l’intercommunalité si besoin (T25). Un vrai transfert dans la console de l’intercommunalité est écarté pour l’instant ; à revoir si l’usage le demande.
4. **Ouverture à d’autres intercommunalités** : le mode est tranché (17 décembre 2026, décision 0073 : une installation par intercommunalité, code commun). Restent : **qui exploite** chaque installation (l’intercommunalité elle-même ou un exploitant commun), **qui maintient** le code commun et **comment c’est financé** (piste : association des utilisateurs, cotisation) — lié à R2.
