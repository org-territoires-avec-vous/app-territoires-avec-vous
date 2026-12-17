# 0066 — Agenda importé d’OpenAgenda : chaque commune n’y prend que ses événements

- **Statut** : accepté (13 décembre 2026, demande du porteur)
- **Contexte** :
  - Une commune qui a déjà un calendrier ne doit pas le ressaisir. L’import iCal existe (décision 0022). Mais beaucoup d’événements du territoire vivent dans **OpenAgenda**, souvent dans l’agenda d’un office de tourisme qui couvre plusieurs communes.
  - MAT lit OpenAgenda pour son écran « Événements locaux » : trois agendas, depuis le navigateur, avec une clé de lecture (`OPENAGENDA_API_KEY`, `js/mat-widgets.js`). La décision 0054 prévoyait un import par identifiant, dédoublonné.
- **Décision** :
  - **Par commune**, dans la console (Actualités et agenda → Réglages), à côté de l’iCal : l’identifiant de l’agenda OpenAgenda, ou une adresse qui le contient (« …/agendas/<nombre>… »). Migration `0044` : `commune_preference.agenda_openagenda`, date et état du dernier import.
  - **Lu par le serveur**, API v2 (`api.openagenda.com/v2/agendas/<id>/events`, événements en cours et à venir, 100 par page, 10 pages au plus). Une clé de lecture pour toute la plateforme (`OPENAGENDA_API_KEY`). Tâche horaire, chaque agenda relu au plus toutes les 3 heures ; bouton « Importer OpenAgenda maintenant ».
  - **Seuls les événements situés dans la commune** sont importés : code INSEE du lieu, sinon nom de la ville (sans accents, « St » = « Saint »). Un même agenda d’office de tourisme peut donc être déclaré par toutes les communes, chacune n’y prenant que les siens, et l’agenda du territoire (décision 0054) les rassemble. Un événement sans lieu n’est pas importé (rien de deviné) ; l’état le compte (« N situé(s) hors de la commune ou sans lieu »).
  - **Pas de doublon** : un événement déjà dans l’agenda de la commune (saisi ou iCal : même jour à Paris, même titre normalisé) n’est pas importé ; l’état le compte.
  - Un événement = une publication, à sa **première occurrence non terminée** (un événement récurrent n’envahit pas l’agenda). Statut de la source repris dans le titre : « Annulé — », « Reporté — ». Le texte se termine par « Source : OpenAgenda — <adresse de l’événement> » (même adresse que MAT).
  - Comme l’iCal : lecture seule (`source_ical` = « openagenda:<agenda>:<événement> », déclencheur `proteger_import_ical`), source en panne ⇒ **rien n’est retiré** et l’état nomme la panne, retiré de la source ⇒ retiré de l’agenda. L’import iCal ne touche pas aux événements d’OpenAgenda, et inversement.
- **Écarts avec MAT** :
  - Lecture par le serveur, pas par le navigateur : la clé ne part pas chez l’habitant et les événements rejoignent l’agenda de l’application (au lieu d’un écran séparé). L’API d’OpenAgenda n’est donc appelée que par le serveur.
  - Pas de rayon de 20 km autour de la mairie : la commune du lieu fait foi ; « Autour de nous » de l’agenda du territoire joue ce rôle. **Révisé le 17 décembre 2026** : le rayon autour de la mairie, mesuré au lieu de chaque événement, est l’écran « Événements » (décision 0072), dont les agendas sont choisis par l’intercommunalité ; l’import par commune décrit ici ne change pas.
- **Conséquences** :
  - `api.openagenda.com` est injoignable depuis l’environnement de développement : l’import est testé sur une API simulée (`tests/openagenda.test.js`, `tests/db/openagenda.test.js`). **À vérifier en recette** avec un vrai agenda et une vraie clé : forme des champs `location.insee` et `location.city`, pagination `after`.
  - Sans clé, l’état d’une commune qui déclare un agenda dit « clé OpenAgenda non configurée sur la plateforme » ; rien n’est lu.
  - Un événement dont le lieu n’indique ni code INSEE ni ville n’entre jamais : c’est voulu.
