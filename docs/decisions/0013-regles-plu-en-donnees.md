# 0013 — Les règles du PLU sont des données, pas du code

- **Statut** : accepté (5 décembre 2026)
- **Contexte** : BF-33 demande des règles « codées en dur » ; BT-04 interdit tout code propre à une commune.
- **Décision** : règles par zone dans la table `plu_regle`, saisies par le super-admin (hors espace communal), versionnées par date d’approbation. Le PLUi les remplacera par import.
- **Conséquences** : respect de BF-33 sur le fond (seule l’équipe de développement les modifie) sans code par commune.
