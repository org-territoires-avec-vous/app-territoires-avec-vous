# 0089 — Console de la commune : la vue générale d’abord, puis deux groupes d’onglets en couleur

- **Statut** : accepté (demande du porteur, 25 décembre 2026) ; complète la décision 0036, remplace l’ordre des onglets du 19 décembre 2026.
- **Contexte** : treize onglets sur une seule rangée à faire défiler, sans distinguer ce qu’un élu fait chaque semaine de ce qu’il règle une fois.
- **Décision** :
  - la **Vue générale** est le premier onglet, donc celui qui s’ouvre : elle dit ce qui est à traiter ;
  - **Au quotidien** (vert) : Vue générale, Actualités, Signalements, Idées, Objets trouvés (décision 0091), MEL. **Paramétrage et aide** (ocre) : Conseil municipal, Marchés, Annuaire, Bus et trains, Fiche mairie, Apparence, Mise en service, Anomalie ;
  - la couleur n’est jamais seule : le titre du groupe est affiché, et lu avec chaque onglet (`aria-describedby`). Il reste un seul `tablist` : les flèches passent d’un groupe à l’autre ;
  - tous les onglets sont visibles sans défilement horizontal : le quotidien sur une ligne et le paramétrage sur deux au plus au bureau, plusieurs lignes au téléphone (la barre n’y est plus collée en haut, elle masquerait l’écran).
- **Conséquences** : un nouvel onglet de la commune va au paramétrage, sauf s’il est ajouté à `QUOTIDIEN` (`routes/connexion.js`). Les consoles de l’intercommunalité et de la plateforme gardent leur rangée unique. Test : `tests/e2e/console-onglets.test.js`.
