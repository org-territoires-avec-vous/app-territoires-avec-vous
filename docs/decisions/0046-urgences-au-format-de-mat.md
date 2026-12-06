# 0046 — Urgences : la fenêtre de MAT, sans ses numéros locaux ni ses erreurs

- **Statut** : accepté (6 décembre 2026)
- **Contexte** : la fenêtre « Urgences » était une liste de numéros ; MAT présente un panneau montant (entête en dégradé, ✕), un bloc rouge des quatre urgences en tuiles, puis Santé, Lignes d’aide, École, Services publics. Le porteur demande le format de MAT.
- **Décision** : même panneau, mêmes blocs, mêmes couleurs de tuiles (`URGENCES` de `public/essentiel.js`, rendu par `urgencesHtml`). Écarts, tous pour « ne rien inventer » :
  - **Santé et École** de MAT sont propres à Mézières (maison de santé, pharmacie, école) : ici, Santé ne porte que le 3237 national ; pas de bloc École tant que la commune ne saisit pas ces numéros. Le téléphone de la mairie a son bloc.
  - **Lignes d’aide** : MAT affiche deux fois le 3114 et un « centre anti-poison » à un numéro national non vérifié ; on garde 3114, 3919, 119, 3977 et on ajoute le **114** (urgence par SMS) et le **115**. La mention « gratuits 24 h/24 » devient « Numéros gratuits » : le 3977 n’est pas ouvert la nuit.
  - **Services publics** : GRDF (0800 47 33 33) et le dépannage Enedis du département (09 72 67 50 + n°, absent sans département) ; pas les numéros EDF/Enedis nationaux de MAT, non vérifiés.
  - Libellés de rubrique à 0,75 rem (plancher de 12 px, décision 0045) au lieu de 0,6 rem.
- **Conséquences** : un numéro communal (médecin, école) demandera un champ de fiche ; jamais une valeur en dur.
