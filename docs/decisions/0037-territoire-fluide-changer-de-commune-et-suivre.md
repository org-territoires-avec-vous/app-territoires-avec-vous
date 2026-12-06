# 0037 — Le territoire côté habitant : changer de commune, suivre d’autres communes

- **Statut** : accepté (demande du porteur, 6 décembre 2026) ; complète les décisions 0012 et 0022.
- **Contexte** : le porteur veut « du lien et de la fluidité sur le territoire » : voir les actualités de l’intercommunalité, choisir ses notifications (commune, intercommunalité, ou les deux), s’abonner aux actualités d’autres communes, passer d’une commune à l’autre.
- **Décision** :
  - **Un seul écran Actualités, trois onglets** : « Ma commune », celui de l’intercommunalité (à son nom, déjà existant) et « Communes suivies ». Pas d’écran séparé pour l’intercommunalité : l’habitant n’a qu’un endroit où regarder.
  - **Changer de commune** : bouton « Changer de commune » dans l’entête, écran `#communes` listant les communes **servies** (active ou en arrivée) du territoire de l’adresse, chacune avec un lien vers **son** application (chaque commune garde son adresse, son service worker, son installation — décision 0015). Aucune commune d’un autre territoire.
  - **Suivre** : la liste des communes suivies est gardée **sur l’appareil** (`tav_communes_suivies:<adresse>`), sans compte ; leurs actualités publiées sont lues par la fonction d’entrée `app.publications_suivies` (même territoire, communes servies, jamais la commune de l’adresse, photos publiques seulement). La RLS du contexte « public » reste inchangée : elle ne montre toujours que la commune de l’adresse.
  - **Notifications par source** : trois cases (ma commune, l’intercommunalité, les communes que je suis). `push_abonnement.communes_suivies` (≤ 30) est filtré par `app.enregistrer_abonnement` : seules les communes du territoire, servies, autres que la sienne, sont retenues. Une publication notifiée d’une commune part à ses abonnés « Ma commune » **et** aux abonnés du territoire qui la suivent. Changer les communes suivies met l’abonnement à jour.
- **Conséquences** :
  - Les communes suivies vivent sur le téléphone : changer d’appareil les perd (pas de compte habitant, choix assumé).
  - L’agenda reste celui de la commune et des relais ; les événements des communes suivies ne s’y ajoutent pas (à décider si besoin).
  - Tests : `tests/db/territoire-fluide.test.js` (cloisonnement : autre territoire, commune non servie, non publié), `tests/e2e/communes.test.js` (axe, 16 px, 44 px).
