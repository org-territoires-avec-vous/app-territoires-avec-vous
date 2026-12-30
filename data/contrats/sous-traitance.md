<!-- version: 1 | statut: projet | date: 2026-12-30 -->
# Contrat de sous-traitance de données personnelles

Article 28 du règlement (UE) 2016/679 (RGPD). Ce contrat est conclu sous forme électronique, comme le permet l’article 28, paragraphe 9.

**Entre** la commune de {{commune}}, {{commune_adresse}}, ci-après « le responsable de traitement »,

**et** {{exploitant}}, ci-après « le sous-traitant ».

## 1. Objet

Le sous-traitant exploite la plateforme « Territoires Avec Vous » (application des habitants et console d’administration) pour le compte du responsable de traitement. Il traite les données décrites à l’annexe 1, pour les seules finalités qui y figurent.

## 2. Durée

Le contrat prend effet à son acceptation dans la console. Il dure tant que la commune utilise la plateforme. Les obligations de confidentialité survivent à son terme.

## 3. Obligations du sous-traitant

Le sous-traitant :

1. traite les données **uniquement sur instruction documentée** du responsable de traitement : le présent contrat, la configuration faite dans la console et les demandes écrites. Il l’informe immédiatement s’il estime qu’une instruction viole la réglementation ;
2. garantit la **confidentialité** : seules les personnes qui en ont besoin accèdent aux données, et elles sont tenues au secret ;
3. met en œuvre les **mesures de sécurité** de l’annexe 3, et ne les diminue pas sans en informer le responsable de traitement ;
4. ne fait appel à un **sous-traitant ultérieur** qu’avec l’autorisation générale du responsable de traitement pour ceux de l’annexe 2. Il l’informe par écrit 30 jours avant tout ajout ou remplacement, ce qui lui permet de s’y opposer. Il impose à chacun les mêmes obligations et en reste responsable ;
5. **aide** le responsable de traitement à répondre aux demandes d’exercice des droits (accès, rectification, effacement, opposition, limitation) dans un délai de 8 jours. Il lui transmet sans délai toute demande reçue directement ;
6. l’aide à garantir la sécurité, à notifier les violations et, si besoin, à mener une analyse d’impact et à consulter l’autorité de contrôle ;
7. **notifie toute violation** de données personnelles au responsable de traitement dans un délai de 48 heures après en avoir eu connaissance, avec la nature de la violation, les catégories et le nombre approximatif de personnes et d’enregistrements concernés, les conséquences probables, les mesures prises ou proposées, et un contact ;
8. **ne transfère aucune donnée hors de l’Union européenne**, sauf ce que l’annexe 2 mentionne expressément ;
9. applique les **durées de conservation** de l’annexe 1 ;
10. au terme du contrat, et au choix du responsable de traitement, **restitue** les données dans un format lisible puis **les supprime**, ou les supprime directement, copies et sauvegardes comprises, au plus tard à l’expiration du cycle de sauvegarde, et en atteste par écrit ;
11. tient un **registre** des traitements effectués pour le compte du responsable de traitement (article 30, paragraphe 2) ;
12. met à disposition toute information nécessaire pour démontrer le respect de ces obligations, et permet des **audits**, à raison d’un par an au plus, sauf violation, avec un préavis de 30 jours.

## 4. Obligations du responsable de traitement

Le responsable de traitement :

- fournit les données et la configuration nécessaires ;
- informe les habitants, par la page « Données personnelles » de l’application ;
- tient son propre registre des traitements ;
- désigne les comptes autorisés dans la console et retire ceux qui n’ont plus lieu d’être ;
- valide les durées de conservation de l’annexe 1.

## 5. Acceptation

Le contrat est accepté dans la console par le maire ou par une personne habilitée à engager la commune. La plateforme conserve la preuve de cette acceptation : nom, fonction, adresse e-mail, date et heure, version et texte exact du contrat. Une copie est envoyée à la mairie. Le sous-traitant est engagé par la mise à disposition de ce texte dans la console.

Toute modification du contrat donne lieu à une nouvelle version, soumise à une nouvelle acceptation.

## Annexe 1 — Description des traitements

Opérations effectuées par le sous-traitant : hébergement, stockage, sauvegarde, envoi des e-mails et des notifications, réponses de l’assistant, support et maintenance.

| Traitement | Personnes | Données | Conservation |
| --- | --- | --- | --- |
| Signalements | Habitants et usagers | Catégorie, description, photo facultative, lieu, date, contact facultatif | 1 mois après la clôture |
| Boîte à idées | Habitants | Texte, thème, date, nombre de votes, réponse de la mairie | 1 an après la réponse |
| Questions à l’assistant MEL | Habitants | Texte de la question, réponse, date | 30 jours |
| Notifications | Habitants abonnés | Adresse d’abonnement et clés du navigateur, commune, préférences | Jusqu’au désabonnement ; 30 jours pour un abonnement invalide |
| Console d’administration | Élus et agents | Nom, e-mail, rôle, sessions, journal des actions, anomalies signalées | Compte : durée de la fonction ; journal et anomalies : 1 an |
| Conseil municipal | Élus | Nom, fonction, délégation, commissions ; photo avec l’accord de l’élu | Durée du mandat |
| Annuaire | Responsables d’associations, entrepreneurs | Coordonnées publiques ou saisies par l’intéressé | Tant que la structure existe |
| Preuve du présent contrat | Signataire | Nom, fonction, e-mail, date | Durée du contrat, puis 5 ans |

La mesure d’audience ne porte que sur des compteurs, sans identifiant, sans cookie et sans adresse IP.

## Annexe 2 — Sous-traitants ultérieurs autorisés

| Sous-traitant | Service | Données | Lieu |
| --- | --- | --- | --- |
| Scaleway SAS | Hébergement, base de données, stockage des fichiers, envoi des e-mails | Toutes | France |
| Mistral AI | Réponses de l’assistant MEL que la commune n’a pas déjà fournies | Texte des questions | Union européenne |

Les **services de notification des navigateurs** (Google, Apple, Mozilla) reçoivent l’adresse d’abonnement et un message chiffré qu’ils ne peuvent pas lire. Cette transmission est imposée par le fonctionnement des notifications ; ces services peuvent être situés aux États-Unis.

## Annexe 3 — Mesures de sécurité

- **Cloisonnement** : chaque commune ne voit que ses données. La base elle-même l’applique, et des tests automatiques le vérifient.
- **Chiffrement en transit** : HTTPS obligatoire et en-têtes de sécurité stricts.
- **Accès à la console** : code à usage unique envoyé par e-mail, rôles par commune, journal des actions, y compris celles du support.
- **Habitants** : aucun compte, aucune adresse IP enregistrée, position arrondie et jamais enregistrée pour « Autour de moi », photos de signalement privées.
- **Sauvegardes** : automatiques, avec des restaurations testées.
- **Secrets** : jamais dans le code, avec une recherche automatique à chaque modification.
- **Hébergement** : en France, chez un hébergeur soumis au droit européen.
