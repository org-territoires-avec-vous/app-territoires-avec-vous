# Dossier RGPD — modèles à compléter et à signer

Ces documents conditionnent la mise en production (`docs/expression-de-besoin.md`, « RGPD »). Ce sont des **modèles** : les crochets `[…]` se remplissent, et le tout se relit avec le délégué à la protection des données (DPO) de chaque collectivité avant signature. Ils décrivent ce que **le code fait réellement** au 20 décembre 2026 (tables de `db/migrations/`, tâches de `lib/taches.js`), pas ce qu’on voudrait qu’il fasse.

| Document | Qui le tient | Qui signe |
| --- | --- | --- |
| [`registre-commune.md`](registre-commune.md) | chaque commune (une copie par commune) | le maire |
| [`registre-intercommunalite.md`](registre-intercommunalite.md) | l’intercommunalité | le président |
| [`contrat-sous-traitance.md`](contrat-sous-traitance.md) | l’intercommunalité (exploitante), avec chaque commune | **communes : accepté dans la console** par le maire ou une personne habilitée (décision 0095, texte : [`data/contrats/sous-traitance.md`](../../data/contrats/sous-traitance.md)). Modèle papier : seulement si l’exploitant est un tiers |

## 1. Qui est responsable de quoi (à trancher avec le DPO)

Modèle retenu dans ces documents, conforme à `docs/architecture.md` et `docs/risques-et-questions.md` :

- **chaque commune** est responsable des traitements des habitants qui s’adressent à elle (signalements, idées, questions à MEL, notifications de la commune, comptes de ses élus et agents) ;
- **l’intercommunalité** est responsable de ses propres traitements (publications du territoire, signalements qui lui sont transmis, comptes de ses agents) ;
- **l’exploitant** de la plateforme est **l’intercommunalité** (porteur, 30 décembre 2026) : **sous-traitante** de chaque commune, et responsable de ses propres traitements.

La page « Données personnelles » affichée aux habitants (`i18n/fr.json`, clé `donnees-personnelles.responsable`) le dit ainsi depuis le 30 décembre 2026.

⚠️ À régler par l’intercommunalité : l’autorisation de son président à signer (délibération), et la situation de **toute personne extérieure qui administre la plateforme** (accès super-admin, maintenance) : si elle n’est pas son agent, elle est un sous-traitant ultérieur, à ajouter à l’annexe 2 du contrat.

## 2. Durées de conservation : promises et appliquées

La page « Données personnelles » annonce des durées : une durée annoncée sans purge serait une information fausse donnée aux habitants. Depuis la migration `0060` (décision 0082), `app.purger_rgpd()` les applique toutes les heures (`lib/purge-rgpd.js`), photos et captures effacées du stockage ; vérifié par `tests/db/purge-rgpd.test.js`. Les durées sont celles proposées ci-dessous, **à confirmer par le DPO** (la page le dit encore).

| Donnée | Durée annoncée | Appliquée par le code ? |
| --- | --- | --- |
| Questions posées à MEL | 30 jours | ✅ `app.purger_mel()`, chaque jour |
| Limites de débit (empreintes salées, jamais d’adresse IP) | — | ✅ purge horaire ; tentatives de connexion : 1 h |
| Demandes de correction de l’annuaire (code envoyé) | — | ✅ 1 jour |
| Signalements (texte, photo, lieu, contact) | 1 mois après clôture (résolu ou rejeté) — migration `0072` | ✅ photo comprise ; un signalement jamais clos n’est pas effacé |
| Idées | 1 an après la réponse (retenue ou non retenue) | ✅ date de réponse `statut_le` posée à chaque changement de statut ; « à l’étude » n’est pas effacée |
| Abonnements aux notifications | jusqu’au désabonnement | ✅ un abonnement en échec (404/410) est effacé 30 jours après ; un abonnement renouvelé entre-temps est remis à zéro |
| Sessions et liens de connexion des admins | jusqu’à expiration | ✅ |
| Comptes des admins | durée du mandat ou de la fonction | ⚠️ retrait manuel par la commune, aucun rappel |
| Journal des actions des admins | 1 an | ✅ |
| Preuve d’acceptation du contrat (nom, qualité, e-mail, texte) | durée du contrat, puis 5 ans | ⚠️ manuelle : l’application ne peut pas la supprimer (décision 0095) |
| Signalements d’anomalie des consoles (captures) | 1 an après l’envoi (aucune clôture n’existe) | ✅ capture comprise |

Reste, une fois les durées validées par le DPO : retirer de la page la mention « en cours de validation » (`i18n/fr.json`, `donnees-personnelles.a_valider`), et fixer la durée des statistiques (compteurs sans identifiant). Changer une durée = une migration qui remplace `app.purger_rgpd()` **et** le texte de la page, dans la même PR.

## 3. Faut-il une analyse d’impact (AIPD) ?

A priori **non**, à confirmer par le DPO. Des neuf critères de la CNIL, un seul est approché (données de localisation : le lieu d’un signalement, et une position arrondie jamais enregistrée pour « Autour de moi ») ; il en faut deux. Pas de données sensibles demandées, pas de profilage, pas de surveillance systématique, pas de décision automatisée (MEL renseigne, ne décide rien). Le raisonnement, s’il est validé, se garde au dossier.

## 4. Ce qui part hors de la plateforme

| Destinataire | Ce qu’il reçoit | Lieu |
| --- | --- | --- |
| Scaleway (hébergement, base, fichiers, e-mails TEM) | tout ce qui est stocké ; adresses des destinataires des e-mails | France |
| Mistral AI | le texte des questions posées à MEL, quand ni la FAQ ni l’arbre ni le cache ne répondent | France / UE (lieu de traitement à confirmer dans son contrat) |
| Services de notification des navigateurs (Google, Apple, Mozilla) | l’adresse d’abonnement et un message **chiffré** qu’ils ne peuvent pas lire | ⚠️ États-Unis possible ; imposé par le fonctionnement des notifications Web Push |
| API Géo de l’État (`geo.api.gouv.fr`), par le serveur | une position arrondie, pour trouver la commune du point | France |
| IGN (`data.geopf.fr`, `apicarto.ign.fr`), par le navigateur | l’adresse IP de l’habitant (fonds de carte, zonage) | France |
| Overpass (`overpass-api.de`), par le navigateur | l’adresse IP de l’habitant (carte 3D) | Allemagne |

La recette (Render) ne contient que des **données fictives** : la base refuse toute autre donnée (décision 0032).
