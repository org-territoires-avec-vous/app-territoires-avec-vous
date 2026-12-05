# 0025 — Déchetteries : données du territoire, « ouverte » calculée à l’heure de Paris

- **Statut** : accepté
- **Contexte** : BF-07. La comcom gère les déchetteries pour ses 25 communes ; l’habitant veut savoir si la plus proche est ouverte maintenant. Un serveur tourne en UTC : une heure lue sans fuseau se trompe d’une à deux heures, et deux fois par an au changement d’heure.
- **Décision** :
  - Sites et fermetures exceptionnelles sont des données du **territoire** : seul son admin écrit (politique `ecrire` en base, testée en contournant la route) ; une mairie et un autre territoire n’y touchent pas.
  - Horaires d’été et d’hiver par jour de semaine, bascules annuelles `MM-JJ`. L’état se calcule à l’heure **légale de Paris** (`Intl`, fuseau `Europe/Paris`), jamais à l’heure du serveur : saison, jour, plage, puis fermeture exceptionnelle (qui l’emporte, avec son motif).
  - Ordre : le site le plus proche du point de la mairie d’abord (distance à vol d’oiseau) ; sans coordonnées de mairie, aucune distance n’est annoncée (ordre alphabétique).
- **Conséquences** : tests aux bascules (31 mars / 1ᵉʳ avril, 30 septembre / 1ᵉʳ octobre), aux changements d’heure et en fermeture exceptionnelle (`tests/dechetteries.test.js`). Un jour férié n’est fermé que si la comcom le saisit en fermeture exceptionnelle (aucun calendrier inventé).
