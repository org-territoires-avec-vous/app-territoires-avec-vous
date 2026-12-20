# 0080 — Retrait de l’encart « Vous êtes à … » de l’accueil

- **Statut** : accepté (demande du porteur, 20 décembre 2026) ; remplace l’affichage décrit par 0075 (bandeau) et 0077 (invitation à écrire à sa mairie).
- **Contexte** : quand la position de la visite tombait dans une autre commune que celle de l’adresse, l’accueil affichait un encart « 📍 Vous êtes à … » (départs, marché du jour, déchetterie, station, lien ou invitation). Le porteur a demandé de l’enlever.
- **Décision** : l’encart et son code client sont retirés (`#autour-ici`, `autourIci`, `lignesAutour`, `invitationMairie`, styles `.autour-ici`). « Autour de moi » reste dans les écrans (Déchets, Marchés, Événements, Services, Carburants, Transports), avec la même règle de position (arrondie, jamais enregistrée, mémoire de la page). La route `POST api/autour` et `lib/invitation.js` restent côté serveur, sans appel, le temps de savoir si l’encart revient sous une autre forme ; à retirer sinon.
- **Conséquences** : l’habitant hors de sa commune ne voit plus, à l’accueil, ce qui est autour de lui ni l’invitation à écrire à sa mairie (décision 0077) ; il le retrouve écran par écran avec « Autour de moi ».
