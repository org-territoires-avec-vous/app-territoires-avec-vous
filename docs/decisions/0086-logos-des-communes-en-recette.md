# 0086 — Logos des communes en recette : relevés sur les sites des mairies, posés au démarrage

- **Statut** : accepté (23 décembre 2026)
- **Contexte** : les 25 communes sont ouvertes en recette ; 23 affichaient l’icône générique. Le porteur demande leurs logos en icône d’application, lisibles sur le fond bleu.
- **Décision** :
  - logos pris sur le **site officiel** de chaque mairie (celui de Mézières dans MAT), à défaut le blason qu’elle y affiche. Une commune sans logo trouvé garde l’icône générique : rien n’est dessiné ni deviné ;
  - retouche : fond extérieur transparent, blanc intérieur conservé, **liseré blanc** pour se détacher du bleu. Un logo écrit en blanc reçoit un cartouche foncé. Icône PNG 512, fond blanc, dessin dans la zone sûre « maskable » (décision 0048) ;
  - fichiers dans `data/logos-recette/<slug>.png` et `<slug>-icone.png`, posés par `lib/logos-recette.js` au démarrage, **en recette seulement**, sur des communes fictives. Jamais par-dessus un logo ou une icône existants ; un logo retiré par la mairie ne revient pas ;
  - commune sans identité : créée avec les noms déjà affichés par défaut et la palette bleue, modifiables dans la console.
- **Conséquences** :
  - un logo appartient à sa commune : son accord est nécessaire avant toute mise en production, où ce mécanisme ne s’exécute pas ;
  - l’étape « Identité » de l’arrivée apparaît remplie pour ces communes de recette ;
  - ajouter une commune : déposer ses deux fichiers, sans toucher au code.
