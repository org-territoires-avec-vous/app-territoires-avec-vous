# 0039 — La charte de MAT, côté habitant et côté console

- **Statut** : accepté
- **Contexte** : la présentation au territoire demande un rendu « format cible ». Côté habitant, le bouton « Retour à l’accueil » était blanc sur un fond presque blanc, les cases à cocher étaient les carrés natifs du navigateur, et le titre d’un écran s’encadrait de noir à l’ouverture. La console d’administration était une page brute (fond blanc, onglets grisés), et le message « enregistré » s’affichait en haut de l’onglet, hors du champ visuel de qui venait de cliquer en bas.
- **Décision** :
  - Habitant : écran à la manière des panneaux de MAT (bandeau de titre en dégradé de la couleur de la commune), bouton retour plein, cases de MAT (carré arrondi, coche blanche sur la couleur principale). Le titre reçoit toujours le focus à l’ouverture, sans cadre (ce n’est pas une commande).
  - Console : charte de l’administration de MAT (fond chaud, bandeau vert, onglets soulignés avec icône décorative, formulaires et lignes en cartes, interrupteurs), en gardant les seuils de la plateforme (texte ≥ 16 px, cibles ≥ 44 px, AA).
  - Retour d’enregistrement : la zone d’état est un bandeau fixe en bas d’écran (toujours visible), qui s’efface après 6 s ; une erreur reste. Le bouton d’envoi d’un formulaire est grisé tant que rien n’a été modifié.
- **Conséquences** : un formulaire de la console ajouté par `remplir()` est suivi automatiquement ; un formulaire qui doit pouvoir s’envoyer sans modification porte `data-libre`.
