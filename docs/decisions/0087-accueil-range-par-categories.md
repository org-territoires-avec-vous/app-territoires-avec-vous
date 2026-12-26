# 0087 — L’accueil se range par catégories, un lien externe choisit la sienne

- **Statut** : accepté (demande du porteur, 24 décembre 2026)
- **Contexte** : dans la console, les tuiles formaient une seule liste alors que l’habitant les voit par catégories dans un ordre fixe : « Monter » ou « Descendre » restait souvent sans effet visible. Tous les liens externes tombaient dans « Réseaux mairie et citoyens ». « Ajouter une tuile » ne proposait plus que « Conseil municipal », déjà ouvert depuis « Contacter la mairie ».
- **Décision** :
  - La console montre l’accueil comme l’habitant : une carte par catégorie. « Monter » / « Descendre » déplacent la **catégorie** ; les flèches ↑ ↓ déplacent une tuile **dans sa catégorie**, jamais au-delà. La nouvelle place est dite et surlignée.
  - Une tuile de la plateforme garde la catégorie du référentiel. Un **lien externe** choisit la sienne, à l’ajout puis à tout moment, parmi les catégories existantes et une nouvelle, « **Liens utiles** ».
  - « Ajouter une tuile » est supprimé. Une tuile « Conseil municipal » déjà posée reste, et peut être retirée.
  - Base (migration `0065_categories_accueil.sql`) : `tuile.rubrique`, réservée aux liens (NULL = « Réseaux mairie et citoyens »). L’ordre des catégories n’a pas de table : c’est celui de leur première tuile, le serveur enregistrant la grille groupée. Les grilles existantes sont renumérotées dans l’ordre où l’habitant les voyait.
  - **Révision (porteur, 26 décembre 2026)** : « Services du territoire » passe de « Associations et entreprises » à « Démarches et services », en dernière place (migration `0067_tuile_services_demarches.sql`). Elle reste une tuile par défaut ; une mairie qui l’a masquée ou qui a changé l’ordre des catégories garde ses choix.
- **Conséquences** : l’ordre des catégories peut différer d’une commune à l’autre (écart avec MAT, demandé par le porteur). La mairie ne crée ni ne renomme de catégorie. Une catégorie sans tuile affichée n’apparaît pas chez l’habitant. `module.ajoutable` ne sert plus à la console.
