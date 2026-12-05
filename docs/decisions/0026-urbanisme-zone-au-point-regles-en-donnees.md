# 0026 — Urbanisme : zone au point demandé, règles en données, rien d’emprunté au voisin

- **Statut** : accepté
- **Contexte** : BF-28, BF-33 et décision 0013 (règles du PLU en base, saisies par l’équipe). Un point demandé par l’habitant peut tomber dans la commune voisine ; un PLUi couvre plusieurs communes.
- **Décision** :
  - La zone vient du Géoportail de l’Urbanisme (`zone-urba`) au point demandé, la mairie par défaut. Le document affiché est, dans l’ordre : celui de la règle saisie, celui du Géoportail, celui de la fiche ; sinon aucun.
  - Une zone dont la partition désigne une autre commune (`DU_<insee>` différent) est « hors commune » : ni nos règles ni notre zone ne lui sont attribuées. Une partition intercommunale (SIREN) est admise.
  - Règles par zone dans `plu_regle`, saisies par le super-admin seul (`POST /api/admin/plateforme/plu`) ; la base refuse toute autre écriture (testé pour l’admin de la commune et celui du territoire). La plus récente approbation l’emporte.
  - Commune au RNU (fiche `sans_plu`) : message dédié, aucune zone demandée. Fiche non renseignée : « sans PLU » reste inconnu, jamais « non ».
- **Conséquences** : les règles d’une commune ne s’affichent qu’une fois saisies par l’équipe, à partir du règlement officiel. Les E2E injectent des sources hors ligne pour la fiche comme pour l’environnement.
