# 0011 — Palette de couleurs fermée

- **Statut** : accepté (T09 : 12 couleurs, `lib/palette.js`)
- **Contexte** : des couleurs libres ne garantissent pas le contraste AA (MAT a corrigé ses thèmes sur neuf passes d’audit).
- **Décision** : la commune choisit parmi 8 à 12 couleurs principales, chacune livrée avec ses déclinaisons (texte, fond, survol, thème sombre) vérifiées AA en CI.
- **Conséquences** : moins de liberté graphique ; aucun contrôle de contraste à refaire par commune.
