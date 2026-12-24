# 0085 — L’invitation à écrire à sa mairie revient, dans les écrans « Autour de moi »

- **Statut** : remplacé par 0088 (fenêtre, sans e-mail) ; accepté (demande du porteur, 22 décembre 2026) ; reprend l’invitation de 0077, sans l’encart d’accueil retiré par 0080.
- **Contexte** : l’encart « Vous êtes à … » a été enlevé de l’accueil, et l’invitation « Proposer l’application à la mairie de X » est partie avec lui. Le porteur la veut toujours, pour les visiteurs hors de l’intercommunalité.
- **Décision** :
  - Dans les six écrans (Déchets, Marchés, Événements, Services, Carburants, Bus et trains), un appui sur « Autour de moi » **hors du territoire** montre une carte sous les filtres : « X n’a pas encore son application. Celle-ci est celle de Y. » et le lien `mailto:`. Le retour à la mairie la masque. **Rien à l’accueil.**
  - Règles de 0077 inchangées : mail écrit par l’habitant, adresse lue dans l’Annuaire (sinon pas de bouton), page `proposer.html`, rien d’enregistré. Dans le territoire, commune servie ou non : aucune invitation.
  - `POST api/autour` ne rend plus que la commune du point (`{nom, territoire, invitation?}`) : les départs, marchés, déchetteries et prix de l’encart retiré ne sont plus calculés.
- **Conséquences** : une demande de plus par position (pas par écran), après la réponse de l’écran, qui ne l’attend pas ; en panne, pas d’invitation et l’écran suivant réessaie. Tests : `tests/db/autour.test.js`, `tests/e2e/autour.test.js`.
