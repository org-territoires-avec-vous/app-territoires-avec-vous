# 0076 — Vue générale de l’intercommunalité et de la plateforme

- **Statut** : acceptée (19 décembre 2026)
- **Contexte** : le porteur constate en recette qu’aucune statistique d’ensemble n’existe pour l’intercommunalité ni pour le gestionnaire de la plateforme (« super important »), et que les chiffres doivent être « percutants », lisibles par des élus seniors.
- **Décision** :
  - Un onglet **« Vue générale »** dans la console de l’intercommunalité (2ᵉ, après ses actualités) et dans celle du super-admin (1ᵉʳ). Même écran, même lecture (`lib/vue-generale.js`) : la RLS du contexte borne ce qui est lu (l’intercommunalité, ses communes ; le super-admin, toutes). Seules les communes servies (`active`, `en_arrivee`) sont comptées.
  - Les chiffres sont ceux de la Vue générale d’une commune (décision 0040), commune par commune : visites (30 jours, et les 30 précédents pour la tendance), installations, abonnés, signalements et ceux en attente depuis plus de 7 jours, idées, questions à MEL, actualités publiées. Aucun identifiant d’habitant.
  - Abonnés : `app.abonnes_par_commune()` rend des **nombres**, jamais un abonnement (comme `app.abonnes_commune`), à l’intercommunalité (ses communes) et au super-admin seulement (migration `0057`).
  - Présentation : une phrase-titre (visites du mois, portée, tendance « ▲ +12 % sur le mois précédent » — flèche et texte, jamais la couleur seule), sept grandes tuiles à pictogramme, l’histogramme des visites par jour, des classements en barres d’**une seule couleur** (communes, territoires, équipement pour 100 habitants, écrans), puis un tableau commune par commune qui tient lieu de lecture sans graphique.
- **Conséquences** : l’équipement « pour 100 habitants » n’apparaît que pour une commune dont la population est connue (rien d’inventé). Les compteurs de visite restent ceux de l’application (une visite par appareil et par jour).
