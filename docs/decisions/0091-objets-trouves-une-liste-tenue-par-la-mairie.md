# 0091 — Objets trouvés : une liste courte tenue par la mairie

- **Statut** : accepté (demande du porteur, 26 décembre 2026), **photo facultative ajoutée le même jour** à la demande du porteur ; écart avec MAT, qui n’a pas cet écran
- **Contexte** : avec « Services du territoire », la catégorie « Démarches et services » comptait cinq tuiles. Le porteur voulait une sixième tuile utile, en rapport avec la catégorie et sans doublon. Écartées : Conseil municipal, Mes papiers (déjà dans MEL et le guide d’arrivée), Écrire à la mairie (déjà dans l’écran Mairie, et plus engageant).
- **Décision** :
  - La mairie saisit un objet (libellé court, lieu facultatif, date) dans l’onglet « Objets trouvés », groupe « Au quotidien ». Elle le marque « rendu » : il quitte la liste de l’habitant. Ce geste se défait ; rien ne se supprime.
  - L’habitant voit les objets de **sa commune**, du plus récent au plus ancien, et un lien vers « Ma mairie ». Aucun formulaire de réclamation.
  - ⛔ **Ni nom, ni numéro**, dans le texte comme sur la photo : un détail gardé par la mairie sert à reconnaître le propriétaire. La console le rappelle.
  - **Photo facultative** (migration `0070`), une par objet, usage `objet` : compressée dans le navigateur (sans position GPS), affichée entière. ⛔ Elle est **effacée du stockage** quand l’objet est rendu, ou qu’on la retire ou la remplace ; la base refuse une photo sur un objet rendu. Remis dans la liste, l’objet revient sans photo.
  - Tuile par défaut, à côté de « Documents officiels » (décision 0087). La mairie peut la masquer ; l’écran reste au plan du site.
  - Base (migration `0068_objets_trouves.sql`) : table `objet_trouve`, RLS forcée, le public ne lit que les objets non rendus de la commune.
- **Conséquences** : l’écran dit « aucun objet » tant que la mairie n’a rien saisi ; une panne s’affiche « indisponible », jamais « aucun objet ». Aucune donnée personnelle attendue : pas de fiche au registre RGPD, pas de purge. Un objet non rendu reste affiché jusqu’au geste de la mairie.
