# Contrat de sous-traitance de données personnelles (article 28 du RGPD)

> Ce modèle papier ne sert plus que si l’exploitant est un **tiers** ; ici, l’intercommunalité exploite elle-même la plateforme. Les communes acceptent en ligne [`data/contrats/sous-traitance.md`](../../data/contrats/sous-traitance.md) (décision 0095) : toute correction de fond se reporte dans les deux.

Modèle à relire par le DPO de la collectivité, puis à signer en deux exemplaires. Un contrat par collectivité (commune ou intercommunalité). Il complète la convention d’utilisation de la plateforme : en cas de contradiction sur les données personnelles, il prévaut.

**Entre**

- **[Commune de … / Intercommunalité …]**, [adresse], représentée par [nom, qualité], ci-après « le responsable de traitement » ;

**et**

- **[Exploitant]**, [forme, SIREN, adresse], représenté par [nom, qualité], ci-après « le sous-traitant ».

## 1. Objet

Le sous-traitant exploite la plateforme « Territoires Avec Vous » (application des habitants et console d’administration) pour le compte du responsable de traitement. Il traite les données décrites à l’annexe 1, pour les seules finalités qui y figurent.

## 2. Durée

Celle de la convention d’utilisation de la plateforme. Les obligations de confidentialité survivent à son terme.

## 3. Obligations du sous-traitant

Le sous-traitant :

1. traite les données **uniquement sur instruction documentée** du responsable de traitement : le présent contrat, la configuration faite dans la console, et les demandes écrites. Il l’informe immédiatement s’il estime qu’une instruction viole la réglementation ;
2. garantit la **confidentialité** : seules les personnes qui en ont besoin accèdent aux données, et elles sont tenues au secret ;
3. met en œuvre les **mesures de sécurité** de l’annexe 3, et ne les diminue pas sans en informer le responsable de traitement ;
4. ne fait appel à un **sous-traitant ultérieur** qu’avec l’autorisation générale du responsable de traitement pour ceux de l’annexe 2 ; il l’informe par écrit **[30 jours]** avant tout ajout ou remplacement, ce qui lui permet de s’y opposer. Il impose à chacun les mêmes obligations et en reste responsable ;
5. **aide** le responsable de traitement à répondre aux demandes d’exercice des droits (accès, rectification, effacement, opposition, limitation) dans un délai de **[8 jours]** ; il lui transmet sans délai toute demande reçue directement ;
6. l’aide à garantir la sécurité, à notifier les violations, et, si besoin, à mener une analyse d’impact ;
7. **notifie toute violation** de données personnelles au responsable de traitement dans un délai de **[48 heures]** après en avoir eu connaissance, avec : la nature de la violation, les catégories et le nombre approximatif de personnes et d’enregistrements concernés, les conséquences probables, les mesures prises ou proposées, et un contact ;
8. **ne transfère aucune donnée hors de l’Union européenne**, sauf ce que l’annexe 2 mentionne expressément ;
9. applique les **durées de conservation** de l’annexe 1 ;
10. au terme du contrat, et au choix du responsable de traitement, **restitue** les données (export lisible) puis **les supprime**, copies et sauvegardes comprises (au plus tard à expiration du cycle de sauvegarde : [7 jours]), et en atteste par écrit ;
11. tient un **registre** des traitements effectués pour le compte du responsable de traitement (article 30.2) ;
12. met à disposition toute information nécessaire pour démontrer le respect de ces obligations, et permet des **audits**, à raison d’un par an au plus, sauf violation, avec un préavis de [30 jours].

## 4. Obligations du responsable de traitement

Il fournit les données et la configuration nécessaires ; il informe les habitants (page « Données personnelles » de l’application) ; il tient son propre registre ; il désigne les comptes autorisés dans la console et retire ceux qui n’ont plus lieu d’être ; il fixe les durées de conservation de l’annexe 1.

## 5. Signatures

| Pour le responsable de traitement | Pour le sous-traitant |
| --- | --- |
| [Nom, qualité] | [Nom, qualité] |
| Le [date], à [lieu] | Le [date], à [lieu] |

---

## Annexe 1 — Description des traitements

Reprendre les fiches du registre du responsable de traitement ([`registre-commune.md`](registre-commune.md) ou [`registre-intercommunalite.md`](registre-intercommunalite.md)) : finalité, personnes, données, durée de conservation. Opérations effectuées par le sous-traitant : hébergement, stockage, sauvegarde, envoi des e-mails et des notifications, génération de réponses par l’IA, support et maintenance.

## Annexe 2 — Sous-traitants ultérieurs autorisés

| Sous-traitant | Service | Données | Lieu |
| --- | --- | --- | --- |
| Scaleway SAS | Hébergement de l’application, base de données, stockage des fichiers, envoi des e-mails (Transactional Email) | Toutes | France (région Paris) |
| Mistral AI | Réponses de l’assistant MEL non trouvées dans la FAQ, l’arbre ou le cache | Texte des questions | France / UE [à confirmer dans son contrat] |
| [GitHub (Microsoft)] | Hébergement du code source **uniquement** | Aucune donnée personnelle | — |

Transmission imposée par le fonctionnement des notifications, hors du choix du sous-traitant : les **services de notification des navigateurs** (Google, Apple, Mozilla) reçoivent l’adresse d’abonnement et un message **chiffré** qu’ils ne peuvent pas lire. Ils peuvent être situés aux États-Unis.

## Annexe 3 — Mesures de sécurité

Mesures en place dans le code au [date de signature] (référence : dépôt `app-territoires-avec-vous`, `docs/decisions/`) :

- **Cloisonnement par la base** : chaque commune ne voit que ses données, appliqué par la base elle-même (sécurité au niveau des lignes, activée et forcée sur toute table métier) ; le compte de l’application ne peut pas la contourner ; un test automatique « A ne voit ni ne modifie B » accompagne chaque table.
- **Chiffrement en transit** : HTTPS obligatoire (HSTS) ; politique de sécurité du contenu stricte ; en-têtes de sécurité (décision 0078).
- **Accès à la console** : code à usage unique envoyé par e-mail ; jetons de session et de suivi conservés sous forme d’**empreinte** seulement ; rôles par commune ; **journal** des actions des administrateurs, y compris les interventions du super-administrateur.
- **Habitants** : aucun compte ; aucune adresse IP enregistrée (limites de débit sur empreinte salée) ; position arrondie et jamais enregistrée pour « Autour de moi » ; photos de signalement privées, servies par lien temporaire.
- **Sauvegardes** : sauvegardes automatiques de la base managée ; copie logique testée par restauration complète, comparée table par table (décisions 0059, 0064).
- **Secrets** : uniquement en variables d’environnement, jamais dans le code ; recherche automatique de secrets à chaque modification.
- **Configuration** : le service refuse de démarrer en production si un réglage de sécurité manque (décision 0081).
- **Hébergement** : en France, chez un hébergeur soumis au droit européen.
