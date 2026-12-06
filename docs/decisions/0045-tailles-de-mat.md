# 0045 — Les tailles de MAT, recopiées ; seuils mesurés de MAT (12 px, 24 px)

- **Statut** : accepté (6 décembre 2026, demande du porteur) — remplace les seuils de 16 px et 44 px de la règle 8.
- **Contexte** : en recette, le porteur trouve polices, boutons et pied de page « trop gros » face à MAT. TAV s’était donné des seuils plus larges (texte ≥ 16 px, cibles ≥ 44 px) que MAT, qui est totalement conforme au RGAA avec un plancher de 12 px (MAT ADR-0017) et des cibles mesurées au critère WCAG 2.5.8 (24 px).
- **Décision** :
  - les tailles de l’habitant sont celles de `css/mat.css` : bandeau (`.mat-badge`, `.mat-title` 1,5 rem, `.mat-version`), cartes de l’essentiel (`.top-card`, `.top-title`, `.top-main`, `.top-sub`), boutons d’outils (`.header-tool-btn`), rubriques (`.sec`), tuiles (`.card`, `.ico` 44 px, `.ct-label`, `.ct-sub`), écrans (`.panel-hdr`, `.panel-title`, `.panel-body`), formulaires (`.form-label`, `.cat-btn`, `.form-textarea`, `.photo-btn`, `.submit-btn`) et pied de page (`.footer`) ;
  - la fenêtre météo reprend les tailles de MAT ; seul écart, le plancher de 12 px de MAT (ADR-0017) y est appliqué, cet écran figurant dans ce que MAT a « encore à traiter » (étiquettes à 9 px) ;
  - les tests mesurent les seuils de MAT : texte ≥ 12 px, cibles ≥ 24 px. Agrandir reste possible par « Personnalisation » (taille du texte, grandes cibles), comme dans MAT.
- **Conséquences** : la règle 8 de `CLAUDE.md` suit MAT. Tout nouvel écran se recopie de MAT (règle « on calque MAT »).
