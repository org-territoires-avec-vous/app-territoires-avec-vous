# 0041 — Photos et vidéo des actualités, logo, liens externes, tuiles déjà présentes

- **Statut** : accepté
- **Contexte** : retours du porteur sur la recette. Une actualité ne pouvait porter qu’une liste de photos sans interface pour l’envoyer, et aucune vidéo (MAT le permet). Le logo de la commune existait dans le modèle (`commune_identite.logo_media`, servi à `/logo`) sans moyen de l’envoyer. « Ajouter une tuile » proposait Météo, Déchets et « Je participe », déjà présents sur l’accueil (cartes « L’essentiel », écrans Idées et Sondages). Un lien externe n’avait ni pictogramme ni logo. « Enregistrer l’accueil » restait actif sans modification.
- **Décision** :
  - **Photos** : jusqu’à 10 par actualité, compressées dans le navigateur, une description (texte alternatif) par photo. Côté habitant, comme MAT : une photo = une image ; plusieurs = galerie à défilement natif (`scroll-snap`) et barre ◀ « 2 / 5 » ▶ **sous** les photos.
  - **Vidéo** : une par actualité, MP4 de 50 Mo au plus, envoyée telle quelle au stockage (URL présignée, contenu relu : boîte `ftyp`), dans le fil de la commune seulement. **L’engagement d’accessibilité** (sous-titres incrustés, l’essentiel dit à l’oral) est exigé par le serveur **et par la base** (`CHECK`) : jamais une simple case côté interface (RGAA 4.1 à 4.13). Jamais de lecture automatique, `preload="none"`.
  - **Logo** : envoyé depuis l’onglet Apparence (usage `identite`, image publique), aperçu, retrait possible.
  - **Liens externes** : libellé, adresse https, pictogramme d’une **liste fermée** (`ICONES_LIENS`) ou logo envoyé (image publique **de la commune** : FK composite `tuile (image_media, commune_id)`, revérifiée par la route).
  - **Tuiles** : colonne `module.ajoutable` (fausse pour `meteo`, `dechets`, `participer`) ; la console ne propose que les modules ajoutables.
  - « Enregistrer l’accueil » est grisé tant que rien n’a changé (décision 0039).
- **Conséquences** : sans stockage S3 configuré, l’envoi de photos, de vidéos et de logos répond « stockage des fichiers non configuré » (503) : rien n’est inventé. Les photos d’une publication sont désormais vérifiées comme **images**, une vidéo ne peut pas s’y glisser.
