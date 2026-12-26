# 0091 — Objets trouvés : une liste courte tenue par la mairie

- **Statut** : accepté (demande du porteur, 26 décembre 2026) ; écart avec MAT, qui n’a pas cet écran
- **Contexte** : avec « Services du territoire », la catégorie « Démarches et services » comptait cinq tuiles. Le porteur voulait une sixième tuile utile, en rapport avec la catégorie et sans doublon. Écartées : Conseil municipal, Mes papiers (déjà dans MEL et le guide d’arrivée), Écrire à la mairie (déjà dans l’écran Mairie, et plus engageant).
- **Décision** :
  - La mairie saisit un objet (libellé court, lieu facultatif, date) dans l’onglet « Objets trouvés », groupe « Au quotidien ». Elle le marque « rendu » : il quitte la liste de l’habitant. Ce geste se défait ; rien ne se supprime.
  - L’habitant voit les objets de **sa commune**, du plus récent au plus ancien, et un lien vers « Ma mairie ». Aucun formulaire de réclamation.
  - ⛔ **Ni photo, ni nom, ni numéro** : une photo de papiers ou de clés expose leur propriétaire, et un détail gardé par la mairie sert à le reconnaître. La console le rappelle.
  - Tuile par défaut, à côté de « Documents officiels » (décision 0087). La mairie peut la masquer ; l’écran reste au plan du site.
  - Base (migration `0068_objets_trouves.sql`) : table `objet_trouve`, RLS forcée, le public ne lit que les objets non rendus de la commune.
- **Conséquences** : l’écran dit « aucun objet » tant que la mairie n’a rien saisi ; une panne s’affiche « indisponible », jamais « aucun objet ». Aucune donnée personnelle : pas de fiche au registre RGPD, pas de purge. Un objet non rendu reste affiché jusqu’au geste de la mairie.
