# 0004 — Node standard, Express, `pg`, migrations SQL

- **Statut** : proposé
- **Contexte** : portabilité exigée, équipe réduite, RLS à maîtriser finement.
- **Décision** : Node 22 LTS, Express 5 (connu de l’équipe MAT), driver `pg`, SQL écrit à la main, migrations en fichiers `.sql` numérotés. Image Docker unique. Aucune API propre à un hébergeur.
- **Conséquences** : pas d’ORM qui masquerait les politiques RLS ; un peu plus de SQL à écrire ; changement d’hébergeur = changer des variables d’environnement.
