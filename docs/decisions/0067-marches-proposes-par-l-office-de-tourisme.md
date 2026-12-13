# 0067 — Marchés proposés par l’office de tourisme : relevés, puis validés par la mairie

- **Statut** : accepté (13 décembre 2026, demande du porteur)
- **Contexte** :
  - Les marchés se saisissent à la main par chaque mairie (T27, décision 0057). Le porteur demandait pourquoi ils ne sont pas récupérés automatiquement.
  - Sources étudiées : aucune liste nationale sur data.gouv.fr (seulement quelques grandes villes) ; DATAtourisme a une classe « Marché » (environ 5 900 fiches en France, dont 4 % mal typées « événement sportif »), alimentée par les offices de tourisme, mais sa couverture locale n’a pas pu être vérifiée (hôte injoignable en développement) ; OpenStreetMap (`amenity=marketplace`) porte le lieu, rarement les horaires ; les annuaires participatifs (jours-de-marche.fr, JDS) n’ont ni licence ni garantie ; la liste préfectorale de 2020 (Covid) est périmée.
  - La meilleure source du territoire est la page « Nos marchés toute l’année » de l’office de tourisme des Terres du Val de Loire (`https://www.tourisme-terresduvaldeloire.fr/marches/`) : jour, lieu, heures, commune. Mais c’est un texte rédigé, sans licence ni date de mise à jour : le lire automatiquement casserait au premier changement de mise en page, et afficher ses horaires comme sûrs contredirait « ne rien inventer ».
- **Décision** :
  - **Relevé une fois, sur les captures fournies par le porteur le 13 décembre 2026**, dans `data/marches-modeles.json` : identifiant, SIREN de l’intercommunalité (`200070183`), commune, nom, lieu, jours, heures, source (libellé, adresse, date du relevé). Validé au chargement par `lib/marches-modeles.js` (mêmes règles que la saisie de la mairie, adresse en https, date du relevé).
  - **Proposé à la seule commune homonyme du territoire au bon SIREN** (nom comparé sans accents ni ponctuation, « St » = « Saint ») : aucun code INSEE recopié ; un nom absent du territoire ne propose rien.
  - **Rien n’est affiché sans la mairie** : la console (onglet « Marchés ») liste « Proposés par l’office de tourisme », chacun avec un bouton « Ajouter » (`POST api/admin/marches/proposes`, `{ modele }`, journal `marche.creer`). Une proposition ajoutée, même masquée ensuite, n’est plus reproposée (index unique `(commune_id, modele)`, migration `0045`).
  - **La source s’affiche à l’habitant** : « Source : <office de tourisme> (nouvelle fenêtre) (relevé le …) ». Dès que la mairie modifie ce que l’habitant lit (nom, lieu, jours, heures, période, coordonnées), la source s’efface : c’est la mairie qui le dit. Masquer ou réafficher ne l’efface pas.
- **Écarts** :
  - Chaingy (dimanche, place du Bourg) figure sur la page de l’office de tourisme mais n’est pas une commune de la CCTVL : non repris.
  - Ouzouer-le-Marché est une commune déléguée de Beauce la Romaine : le marché est proposé à Beauce la Romaine, lieu « Ouzouer-le-Marché » (la page ne donne pas de place).
  - MAT n’a pas d’écran Marchés : rien à calquer.
- **Conséquences** :
  - La liste vieillit : la relire sur la page de l’office de tourisme avant chaque nouvelle commune, et changer la date de relevé. Une proposition modifiée dans le fichier n’est pas reportée sur un marché déjà ajouté.
  - DATAtourisme reste la piste pour d’autres territoires (même principe : proposer, la mairie valide), une fois sa couverture vérifiée en recette.
