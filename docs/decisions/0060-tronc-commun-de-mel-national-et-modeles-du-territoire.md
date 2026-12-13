# 0060 — Tronc commun de MEL : le national en FAQ de la plateforme, le local en modèles que l’intercommunalité ajoute

- **Statut** : accepté (13 décembre 2026, demande du porteur)
- **Contexte** :
  - Une commune qui ouvre n’avait que dix règles nationales (décision 0027) : MEL répondait mal à des questions communes à tout le territoire, que MAT sait traiter (abri de jardin, piscine, bruit, fibre, déchetteries…).
  - Parmi les règles de MAT (`DIRECT_RULES`), il faut séparer :
    - ce qui vaut partout en France ;
    - ce qui vaut pour un **département** (arrêté préfectoral du Loiret sur le bruit, réseau fibre Lysséo du Loiret) ;
    - ce qui vaut pour une **intercommunalité** (déchetteries, SPANC, OPAH et LAEP de la CC des Terres du Val de Loire) ;
    - ce qui est propre à Mézières (école, crèche, salle, zones du PLU), réservé à sa bascule (T22).
  - Mettre une règle du Loiret en FAQ de la plateforme la ferait répondre dans un autre département ; l’écrire en dur pour un territoire contredit la règle « aucun code propre à une commune ».
- **Décision** :
  - **National → FAQ de la plateforme** (migration `0035`), réécrit sans rien de Mézières :
    - clôture (déclaration selon délibération, secteur protégé ou PLU, article R421-12) ;
    - abri de jardin ;
    - piscine ;
    - extension, véranda ou garage ;
    - poulailler et ruches ;
    - aide de l’État au raccordement à la fibre ;
    - ouverture des compteurs.

    Les seuils de MAT ont été repris et **corrigés** là où ils étaient incomplets : pour la piscine, MAT oubliait la dispense jusqu’à 10 m² et la couverture de 1,80 m. Chaque réponse d’urbanisme donne ses formulaires (16702, 13406). Une question qui nomme le cerfa reste à l’entrée « cerfa ». L’aide fibre n’attrape plus « raccordement » seul : chez MAT, « subvention pour le raccordement au tout-à-l’égout » partait à la fibre.
  - **Local → modèles** (`data/mel-modeles.json`, des données et non du code). Chaque modèle est rattaché à **un** numéro de département ou au **SIREN** d’une intercommunalité. Le SIREN de la CCTVL (200070183) a été donné par le porteur, pas déduit. Dans son onglet MEL, l’intercommunalité voit les modèles de son territoire (son SIREN, ou le département de l’une de ses communes) et en ajoute un **en un clic**. L’entrée du territoire créée garde le motif et l’identifiant du modèle (`faq_entree.modele`, unique par territoire, journal `mel.modele_territoire`). Elle se modifie ou se retire ensuite comme toute entrée du territoire.
  - Le motif « fibre du Loiret » laisse les questions d’aide à la FAQ nationale. Une entrée du territoire passe avant la plateforme, sans quoi l’aide de l’État ne serait plus jamais donnée dans le Loiret.
  - Le LAEP ne recopie ni jour ni horaire (leçon de MAT, ADR-0028) ; le test le refuse.
- **Conséquences** :
  - Rien n’est ajouté d’office à un territoire : l’intercommunalité relit et ajoute (règle « ne rien inventer » : c’est elle qui répond de ses numéros).
  - Un modèle corrigé dans le fichier ne met pas à jour les entrées déjà ajoutées : elles appartiennent au territoire.
  - Ajouter un territoire, c’est ajouter ses modèles dans le fichier, avec son SIREN relevé, jamais deviné.
  - Les règles propres à Mézières restent pour sa bascule (T22), dans la FAQ de la commune.
