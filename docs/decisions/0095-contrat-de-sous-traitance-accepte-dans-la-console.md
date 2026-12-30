# 0095 — Le contrat de sous-traitance s’accepte dans la console de la mairie

- **Statut** : accepté (demande du porteur, 30 décembre 2026) ; complète les décisions 0030, 0071 et 0082.
- **Contexte** : le RGPD (article 28) impose un contrat entre chaque commune et l’exploitant. Le faire signer sur papier par 25 mairies ralentirait l’arrivée. L’article 28, paragraphe 9, admet la forme électronique, à condition de savoir qui a accepté, à quel titre, quand, et quel texte.
- **Décision** :
  - **Un écran avant la console** : à sa connexion, l’admin d’une commune voit le contrat tant qu’il n’est pas accepté. Il indique son nom et sa qualité ; toute personne autre que le maire donne la référence de sa délégation. Deux cases à cocher, aucune pré-cochée.
  - **« Continuer sans accepter »** vaut un jour dans ce navigateur : un agent prépare l’application sans engager la commune. Un rappel reste affiché, et le contrat est une **étape obligatoire** de l’arrivée : sans lui, la commune ne passe pas « active ».
  - **La preuve** (`contrat_accepte`) garde le texte exact, son empreinte, la version, l’exploitant, le nom, la qualité, l’e-mail et la date. L’application n’a **aucun droit** de la modifier ni de la supprimer. Pas d’adresse IP : la plateforme n’en enregistre jamais.
  - **La mairie seule accepte** : ni l’intercommunalité (refus de la base), ni le super-admin en contrôle (refus de la route).
  - **Une copie PDF** part au signataire et à la mairie, et reste téléchargeable. Un e-mail en échec n’annule pas l’acceptation.
  - **Un seul texte**, `data/contrats/sous-traitance.md`, pour l’écran, le PDF et la relecture. Nouvelle version ou nouvel exploitant : l’acceptation est redemandée, l’ancienne preuve reste.
  - **Statut `projet`** : tant que le texte n’est pas validé, l’écran et le PDF disent « sans valeur contractuelle », et la production **refuse de démarrer**. Sans `EXPLOITANT_*`, aucun contrat n’est proposé.
- **Conséquences** :
  - À faire avant la production : renseigner l’exploitant (`EXPLOITANT_*`) — **l’intercommunalité**, choix du porteur du 30 décembre 2026 —, faire relire le texte par un DPO (délais de 30 jours, 8 jours et 48 heures proposés, à confirmer), passer le statut à `valide`.
  - Rien ne vérifie l’identité réelle du signataire au-delà de sa boîte e-mail et de sa déclaration : ce n’est pas une signature électronique qualifiée.
  - L’application reste ouverte aux habitants d’une commune « en arrivée » : faire accepter le contrat avant de leur annoncer l’adresse.
  - L’intercommunalité exploitant elle-même la plateforme, elle n’a pas de contrat à signer pour ses propres traitements ; la page « Données personnelles » nomme la commune responsable et l’intercommunalité sous-traitante.
  - L’effacement de la preuve, 5 ans après la fin du contrat, est manuel (propriétaire de la base).
