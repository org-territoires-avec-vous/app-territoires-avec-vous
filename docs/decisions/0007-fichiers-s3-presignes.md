# 0007 — Fichiers sur stockage S3, envoi présigné

- **Statut** : proposé
- **Contexte** : Cloudinary est américain ; un fichier ne doit pas transiter par le serveur (MAT a dû contourner sa limite de 6 Mo).
- **Décision** : API S3 standard (Scaleway Object Storage). Compression dans le navigateur, URL présignée de 5 min, clé `t/{siren}/c/{insee}/…`, contrôle du type et de la taille après envoi, ligne `media` en base. Photos de signalement privées (lecture présignée).
- **Conséquences** : plus de transformation d’image à la volée ; vignettes produites au moment de l’envoi.
