# Risques et questions ouvertes

## Risques

| # | Risque | Impact | Parade |
| --- | --- | --- | --- |
| R1 | Une politique RLS oubliée ou une FK simple entre communes | Fuite entre mairies | Tests T02 en premier, contrôle catalogue (RLS et FK composites), rôle sans contournement |
| R2 | Un seul développeur pendant le pilote | Blocage en cas d’absence | Second développeur dès T01 (revue de chaque PR) |
| R3 | Délivrabilité des liens e-mail (filtres des mairies) | Admins bloqués | SMTP UE avec SPF/DKIM/DMARC, test sur les messageries des 3 mairies pilotes |
| R4 | Certificats pour les domaines propres des communes | Commune injoignable | Caddy à la demande, liste blanche en base, procédure DNS écrite |
| R5 | Qualité des référentiels (RNE, Annuaire) | Données fausses affichées | Statut « à vérifier » jusqu’à validation humaine |
| R6 | Coût PostgreSQL managé non chiffré | Budget de 2 500 €/an dépassé | Chiffrer sur la grille Scaleway avant T21 |
| R7 | Bascule de Mézières (VAPID, origine) | Perte des abonnés | Même domaine et mêmes clés, test sur copie, retour arrière |
| R8 | Périmètre du pilote large (≈ 30 exigences) | Pilote retardé | Livrer par lots ; MEL et supervision peuvent glisser sans bloquer le lancement |
| R9 | Notifications sur iPhone : PWA installée requise | Seniors non notifiés | QR code + guide d’installation dans le kit de lancement |

## Questions ouvertes

1. **Branche** : je travaille sur `conception` comme demandé (la session imposait `ccr-…`). D’accord ?
2. **RGPD — responsable de traitement** : le tableau des exigences dit « la comcom », la section RGPD dit « chaque commune, l’exploitant sous-traitant ». Lequel ?
3. **Domaine** : `avecvous.fr` est-il réservé, ou à réserver ? Sous-domaine du territoire (`ttvl.avecvous.fr`) souhaité ?
4. **Hébergement** : Scaleway Serverless Containers ou une instance avec Caddy ? Le second gère simplement les domaines propres ; je le recommande.
5. **E-mail** : Scaleway Transactional Email convient-il (France) ?
6. **BF-33** : acceptez-vous des règles PLU en données saisies par le super-admin (décision 0013) plutôt qu’en code ?
7. **Facebook** : la publication et le webhook `#MAT` de Mézières sont-ils abandonnés ou à reprendre en phase 2 ?
8. **Contenus propres à MAT** (conseil municipal, carte 3D, « Le saviez-vous ? », jeu, atelier fichiers) : perdus à la bascule, ou repris comme modules optionnels avant ?
9. **Écart d’audit** : l’admin de MAT utilise un mot de passe partagé, pas GitHub, et MEL appelle encore Claude Haiku pour le PDF REMI. Confirmez-vous l’abandon de cette lecture REMI ou son remplacement par Mistral ?
10. **Liste des alertes conventionnelles** (BF-06) : qui la fixe et quand ?
11. **Communes pilotes** : ✅ Mézières-lez-Cléry, Meung-sur-Loire (grande commune, site existant) et Rozières-en-Beauce (la plus petite, sans site : la PWA y tient lieu de site principal, BF-40 à anticiper). Reste à choisir leurs adresses (BT-10).
12. **Second développeur** : identifié ?
