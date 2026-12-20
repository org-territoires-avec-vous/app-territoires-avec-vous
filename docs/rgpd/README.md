# Dossier RGPD — modèles à compléter et à signer

Ces documents conditionnent la mise en production (`docs/expression-de-besoin.md`, « RGPD »). Ce sont des **modèles** : les crochets `[…]` se remplissent, et le tout se relit avec le délégué à la protection des données (DPO) de chaque collectivité avant signature. Ils décrivent ce que **le code fait réellement** au 20 décembre 2026 (tables de `db/migrations/`, tâches de `lib/taches.js`), pas ce qu’on voudrait qu’il fasse.

| Document | Qui le tient | Qui signe |
| --- | --- | --- |
| [`registre-commune.md`](registre-commune.md) | chaque commune (une copie par commune) | le maire |
| [`registre-intercommunalite.md`](registre-intercommunalite.md) | l’intercommunalité | le président |
| [`contrat-sous-traitance.md`](contrat-sous-traitance.md) | l’exploitant, avec chaque collectivité | le maire (ou le président) et l’exploitant |

## 1. Qui est responsable de quoi (à trancher avec le DPO)

Modèle retenu dans ces documents, conforme à `docs/architecture.md` et `docs/risques-et-questions.md` :

- **chaque commune** est responsable des traitements des habitants qui s’adressent à elle (signalements, idées, questions à MEL, notifications de la commune, comptes de ses élus et agents) ;
- **l’intercommunalité** est responsable de ses propres traitements (publications du territoire, signalements qui lui sont transmis, comptes de ses agents) ;
- **l’exploitant** de la plateforme (`[Exploitant]` : à désigner — prestataire, association, ou l’intercommunalité elle-même pour le compte de ses communes) est **sous-traitant** de chacune.

⚠️ **Contradiction à lever avant la mise en service** : la page « Données personnelles » affichée aux habitants (`i18n/fr.json`, clé `donnees-personnelles.responsable`) nomme **l’intercommunalité** responsable « pour le compte des communes ». Une fois le modèle validé, aligner ce texte (et `docs/expression-de-besoin.md`, qui dit les deux).

## 2. Durées de conservation : promises et appliquées

La page « Données personnelles » annonce des durées. Toutes ne sont pas appliquées par le code : une durée annoncée sans purge est une information fausse donnée aux habitants.

| Donnée | Durée annoncée | Appliquée par le code ? |
| --- | --- | --- |
| Questions posées à MEL | 30 jours | ✅ `app.purger_mel()`, chaque jour |
| Limites de débit (empreintes salées, jamais d’adresse IP) | — | ✅ purge horaire ; tentatives de connexion : 1 h |
| Demandes de correction de l’annuaire (code envoyé) | — | ✅ 1 jour |
| **Signalements** (texte, photo, lieu, contact) | 1 an après clôture | ❌ **aucune purge** |
| **Idées** | 1 an après clôture | ❌ aucune purge, et l’idée n’a pas de date de clôture |
| **Abonnements aux notifications** | jusqu’au désabonnement | ❌ un abonnement expiré (404/410) est marqué `echec_le`, jamais supprimé |
| Sessions et liens de connexion des admins | — | ❌ expirés mais jamais supprimés |
| Comptes des admins | durée du mandat ou de la fonction | ⚠️ retrait manuel par la commune, aucun rappel |
| **Journal des actions des admins** | non annoncée | ❌ aucune durée fixée |
| Signalements d’anomalie des consoles (captures) | non annoncée | ❌ aucune durée fixée |

À faire **avant la mise en production**, une fois les durées validées par le DPO : une purge quotidienne pour chaque ligne ❌ (avec la photo dans le stockage), et retirer de la page la mention « en cours de validation ». Proposition de durées : signalements et idées 1 an après le dernier changement de statut ; abonnement expiré supprimé après 30 jours ; sessions et liens supprimés à expiration ; journal des admins 1 an (recommandation CNIL sur les journaux : 6 mois à 1 an) ; anomalies 1 an après clôture.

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
