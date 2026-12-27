# Registre des activités de traitement — Commune de [Nom de la commune]

Article 30 du RGPD. Une copie par commune, tenue par la mairie. Modèle : voir [`README.md`](README.md) avant de remplir.

- **Responsable de traitement** : Commune de [Nom], [adresse de la mairie], représentée par [nom du maire], maire.
- **Délégué à la protection des données** : [nom ou organisme mutualisé, adresse de contact].
- **Sous-traitant** : [Exploitant], exploitant de la plateforme « Territoires Avec Vous » (contrat de sous-traitance du [date]).
- **Date de création de ce registre** : [date] — **dernière mise à jour** : [date].

Mesures de sécurité communes à toutes les fiches : voir l’annexe 3 du contrat de sous-traitance.

---

## Fiche 1 — Signalements des habitants

| Rubrique | Contenu |
| --- | --- |
| Finalité | Recevoir, traiter et suivre les signalements de problèmes sur l’espace public (voirie, éclairage, propreté…) ; répondre à l’habitant |
| Base légale | Mission d’intérêt public (art. 6.1.e) |
| Personnes concernées | Habitants et usagers qui font un signalement ; personnes éventuellement visibles sur une photo |
| Données | Catégorie, description (2 000 caractères), photo facultative, lieu (coordonnées), date ; **contact facultatif** ; empreinte du lien de suivi (le lien lui-même n’est pas conservé). Aucun compte |
| Destinataires | Agents et élus de la mairie habilités ; destinataires désignés par la mairie pour la catégorie (par e-mail, à chaque envoi ou en un résumé quotidien sans le contact) ; l’intercommunalité si la mairie lui transmet le signalement (catégorie, description, photo, lieu, date — **jamais** le contact ni le lien de suivi) |
| Transferts hors UE | Aucun |
| Durée de conservation | 1 mois après la clôture (résolu ou rejeté), photo comprise — appliquée chaque heure |
| Remarques | Le formulaire demande de ne pas photographier de personnes ; les photos sont privées (lien temporaire). Une note interne de la mairie n’est jamais envoyée à l’habitant |

## Fiche 2 — Boîte à idées

| Rubrique | Contenu |
| --- | --- |
| Finalité | Recueillir les idées des habitants et leurs votes ; publier la suite donnée |
| Base légale | Mission d’intérêt public (art. 6.1.e) |
| Personnes concernées | Habitants qui proposent ou votent |
| Données | Texte de l’idée (500 caractères), thème, date ; nombre de votes (aucun votant identifié) ; statut et commentaire de la mairie |
| Destinataires | Mairie et destinataires qu’elle désigne (par e-mail) ; le public (idées publiées, masquables par la mairie) |
| Transferts hors UE | Aucun |
| Durée de conservation | 1 an après la réponse de la mairie (retenue ou non retenue) — appliquée |

## Fiche 3 — Assistant MEL (questions des habitants)

| Rubrique | Contenu |
| --- | --- |
| Finalité | Répondre aux questions sur les démarches et services ; améliorer les réponses (correction par la mairie) |
| Base légale | Mission d’intérêt public (art. 6.1.e) |
| Personnes concernées | Habitants qui posent une question |
| Données | Texte de la question, réponse donnée, origine de la réponse, date. Aucun identifiant. Un avertissement demande de ne pas saisir de données personnelles |
| Destinataires | Mairie (questions à vérifier) ; **Mistral AI** quand la réponse n’est pas déjà connue (FAQ, arbre, cache) |
| Transferts hors UE | Aucun (Mistral : France / UE, à confirmer dans son contrat) |
| Durée de conservation | 30 jours — ✅ appliquée chaque jour |
| Remarques | MEL renseigne, ne décide rien (pas de décision automatisée, art. 22) |

## Fiche 4 — Notifications sur le téléphone

| Rubrique | Contenu |
| --- | --- |
| Finalité | Envoyer les actualités, alertes et réponses aux signalements choisies par l’habitant |
| Base légale | Consentement (art. 6.1.a) : l’habitant active lui-même les notifications et peut les couper |
| Personnes concernées | Habitants abonnés |
| Données | Adresse d’abonnement fournie par le navigateur et ses clés de chiffrement, commune, préférences (ma commune, mon territoire, communes suivies, niveau d’alerte météo), date. Ni nom ni numéro |
| Destinataires | Service de notification du navigateur (Google, Apple, Mozilla), qui reçoit un message chiffré illisible pour lui |
| Transferts hors UE | ⚠️ Possible vers ces services (États-Unis), inhérent aux notifications Web Push ; contenu chiffré de bout en bout |
| Durée de conservation | Jusqu’au désabonnement ; abonnement invalide (refusé par le service) effacé après 30 jours — appliquée |

## Fiche 5 — Comptes des élus et agents (console d’administration)

| Rubrique | Contenu |
| --- | --- |
| Finalité | Gérer les accès à la console de la commune ; tracer les actions effectuées |
| Base légale | Mission d’intérêt public (art. 6.1.e) |
| Personnes concernées | Élus et agents habilités par la mairie |
| Données | Nom, adresse e-mail, rôle ; sessions (empreinte du jeton, expiration : un an glissant) ; journal des actions (qui, quoi, quand) ; signalements d’anomalie (description, capture d’écran facultative) |
| Destinataires | Mairie ; super-administrateur de la plateforme (support, interventions marquées au journal) |
| Transferts hors UE | Aucun |
| Durée de conservation | Compte : durée de la fonction (retrait par la mairie) ; sessions : jusqu’à expiration ; journal : 1 an ; anomalies : 1 an après l’envoi — appliquées |

## Fiche 6 — Conseil municipal (trombinoscope)

| Rubrique | Contenu |
| --- | --- |
| Finalité | Présenter les élus aux habitants |
| Base légale | Mission d’intérêt public (art. 6.1.e) ; **consentement** de l’élu pour sa photo (art. 6.1.a) |
| Personnes concernées | Membres du conseil municipal |
| Données | Prénom, nom, fonction, délégation, commissions et représentations ; photo **seulement avec l’accord de l’élu** (exigé par la base). Ni âge, ni profession, ni nombre de mandats |
| Destinataires | Le public |
| Transferts hors UE | Aucun |
| Durée de conservation | Durée du mandat ; photo retirée dès que l’accord est retiré |

## Fiche 7 — Annuaire des associations et entreprises

| Rubrique | Contenu |
| --- | --- |
| Finalité | Faire connaître les associations et entreprises de la commune |
| Base légale | Mission d’intérêt public (art. 6.1.e) |
| Personnes concernées | Responsables d’associations, entrepreneurs individuels |
| Données | Données déjà publiques (répertoire Sirene, page du site de la commune) ; compléments saisis par l’intéressé (description, téléphone, e-mail), vérifiés par un code envoyé à l’adresse connue de la fiche |
| Destinataires | Le public ; la mairie (mail quotidien des changements) |
| Transferts hors UE | Aucun |
| Durée de conservation | Tant que la structure existe ; l’intéressé peut retirer sa fiche (masque réversible), la mairie peut la masquer. Codes de vérification : 1 jour — ✅ |
| Remarques | Droit d’opposition exercé directement par le retrait |

## Fiche 8 — Mesure d’audience

| Rubrique | Contenu |
| --- | --- |
| Finalité | Connaître la fréquentation des services de l’application |
| Base légale | Mission d’intérêt public (art. 6.1.e) ; exemption de consentement (aucun traceur, art. 82 de la loi Informatique et Libertés) |
| Données | Compteurs par jour et par service ; nombre d’installations. **Aucun identifiant**, aucun cookie, aucune adresse IP |
| Destinataires | Mairie, intercommunalité |
| Durée de conservation | [à fixer] |
