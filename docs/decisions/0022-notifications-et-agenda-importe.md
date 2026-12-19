# 0022 — Notifications par commune, agenda importé en lecture seule

- **Statut** : accepté
- **Contexte** : BF-10 et BF-06 : une notification de A ne doit atteindre aucun abonné de B ; l’habitant choisit « Ma commune » et « Mon territoire » séparément ; une commune peut importer un agenda iCal pendant la transition. MAT a perdu des abonnements en les supprimant sur 404/410 (ADR-0034).
- **Décision** :
  - Destinataires lus en contexte « systeme » de la commune (canal commune) ou du territoire (canal territoire, filtré par les cibles) : la RLS borne la requête, le filtre n’est pas qu’applicatif.
  - 404/410 ⇒ `echec_le`, jamais de suppression ; l’abonnement en échec n’est plus sollicité. Le réabonnement passe par une fonction d’entrée (`app.enregistrer_abonnement`) qui efface `echec_le` ; un endpoint rattaché à une commune ne passe jamais à une autre.
  - Publications programmées : une seule requête atomique les publie (`app.publier_programmees`) ; seules celles qu’elle a publiées sont notifiées, donc une fois, même à plusieurs instances.
  - Agenda iCal : événements identifiés par leur UID, non modifiables à la main (déclencheur : seuls l’import et le super-admin y touchent). Une source en panne ne retire rien et l’état de l’import nomme la panne ; un événement retiré de la source est retiré de l’agenda.
- **Conséquences** : l’abonnement réel au service push du navigateur se vérifie en recette (réseau) ; en CI, le service push est simulé. Les heures sans fuseau d’un agenda iCal sont lues à l’heure de Paris.
- **Complément (19 décembre 2026)** — signalé en recette : une publication « sans notification », sans pastille, et aucun moyen visible de s’abonner.
  - Cause : clés `VAPID_*` absentes sur Render ⇒ `api/push/cle` en 503, le bloc « Notifications » de l’accueil se **masquait** en silence et rien n’était envoyé. Le bloc dit désormais « pas encore disponibles ».
  - La console affiche le bilan de l’envoi (`notification` de la réponse) : non demandée, non configurée, aucun abonné, échec, ou N abonnés. Un « Publication enregistrée » seul se lisait comme un envoi réussi.
  - Pastille « non lues » sur la tuile Actualités, comme MAT (`refreshActusBadge`) : identifiants des deux onglets non vus sur l’appareil (`tav_actus_vues:<chemin>`), marqués vus à l’ouverture de l’écran ; `setAppBadge` sur l’icône installée (page et service worker).
