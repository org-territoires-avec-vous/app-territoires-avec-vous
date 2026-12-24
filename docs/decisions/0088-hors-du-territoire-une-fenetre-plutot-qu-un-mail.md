# 0088 — Hors du territoire, une fenêtre plutôt qu’un e-mail

- **Statut** : accepté (demande du porteur, 24 décembre 2026) ; remplace l’invitation par e-mail de 0077 et sa carte de 0085.
- **Contexte** : hors du territoire, une carte proposait un e-mail pré-rempli à la mairie de la commune du point. Le porteur le juge intrusif et préfère une fenêtre sympathique : « vous n’êtes pas sur le territoire, parlez-en à votre municipalité ».
- **Décision** :
  - Après un « Autour de moi » hors du territoire (six écrans), une fenêtre au format des autres panneaux : « Bienvenue, vous êtes à X ! », l’application est celle de Y, « Parlez-en à votre mairie », bouton « Continuer ma visite », lien vers la page `proposer.html` à montrer à sa mairie.
  - **Une fois par visite** : `sessionStorage` garde un simple drapeau, ni la commune ni la position. **Rien à l’accueil** (0080), et la position n’est jamais demandée pour cette fenêtre.
  - L’e-mail (`mailto:`), la carte et la lecture de l’adresse de la mairie dans l’Annuaire sont retirés.
  - La fenêtre ne dit plus « X n’a pas encore son application » : nous ne le savons pas (X peut avoir la sienne ailleurs).
- **Conséquences** : un visiteur qui n’appuie jamais sur « Autour de moi » ne voit pas la fenêtre. Un appel externe de moins (Annuaire). La commune du point n’est plus demandée une fois la fenêtre montrée. Tests : `tests/db/autour.test.js`, `tests/e2e/autour.test.js`.
