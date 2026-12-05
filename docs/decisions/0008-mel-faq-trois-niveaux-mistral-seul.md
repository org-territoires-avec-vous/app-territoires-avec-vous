# 0008 — MEL : FAQ en base sur trois niveaux, Mistral seul

- **Statut** : accepté (T18 ; mise en œuvre : décision 0027)
- **Contexte** : les `DIRECT_RULES` de MAT sont des regex en dur, mêlant démarches nationales et faits de Mézières ; l’arbre existe en trois copies ; un appel Claude subsiste.
- **Décision** : moteur de normalisation repris ; réponses directes en **FAQ en base** (plateforme → territoire → commune, la plus locale gagne) ; arbre en base, une copie ; Mistral en dernier recours, contexte limité aux données de la commune, budget plafonné. Aucun autre fournisseur d’IA.
- **Conséquences** : les règles de MAT deviennent des données (migration à écrire) ; le mail de correction (BF-55) alimente la FAQ sans code.
