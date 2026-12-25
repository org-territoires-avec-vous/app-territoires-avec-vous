# 0030 — Arrivée d’une commune : étapes enregistrées, « active » sur conditions lues en base

- **Statut** : accepté
- **Contexte** : BF-61 (formulaire d’arrivée, environ 1 heure), BF-62 (calendrier type J-30 → J+30). Une commune activée par l’admin du territoire entre « en arrivée » (T08, T10) ; il faut qu’elle ne devienne « active » qu’une fois l’essentiel en place, sans dépendre d’une case cochée par erreur.
- **Décision** :
  - Neuf étapes dans l’ordre de BF-61. **Cinq obligatoires**, dont la condition est **lue en base** au moment de la validation et à nouveau au moment de terminer : identité enregistrée, adresse rattachée, deux administrateurs de la commune, fiche préremplie sans champ « à vérifier », au moins une catégorie de signalement active et chacune reçue par quelqu’un (un destinataire, ou la mairie à défaut : décision 0090). Les quatre autres (salles et services, documents, dix questions fréquentes, tuiles externes) se valident sur déclaration.
  - Chaque validation est enregistrée (`arrivee_etape`, journalisée) : le parcours reprend où il s’est arrêté, avec la prochaine étape et, pour chaque étape obligatoire, ce qui manque, en clair.
  - Passage à « active » par la fonction `app.terminer_arrivee()` (la mairie ne modifie pas la table `commune`) : seulement la commune du contexte, seulement depuis « en arrivée ». L’appelant vérifie les étapes dans la même transaction.
  - Calendrier type calculé depuis la date de lancement (J0), en **jours de calendrier** (leçon ADR-0031 de MAT), jamais en durées.
  - Kit de lancement : QR code de l’adresse (SVG produit par le serveur, bibliothèque `qrcode-generator`, MIT, sans dépendance), affiche A4 à imprimer, article pour le bulletin. Rien d’inventé : sans adresse, pas de kit ; sans date, l’article n’en donne pas.
  - Les dix questions fréquentes sont des entrées de FAQ de la commune, source `arrivee`, remplacées en bloc ; les corrections de la mairie (source `correction`) ne sont pas touchées.
- **Conséquences** :
  - La console présente la liste des étapes, le calendrier, la fin du parcours et le kit ; les écrans de saisie de chaque étape (identité, fiche, catégories, tuiles, FAQ) restent à construire sur les routes existantes.
  - La recette chronométrée (« moins d’une heure ») est manuelle, sur la commune fictive de recette (T21) : chronomètre lancé à la première connexion de l’admin, arrêté au passage « active » ; durée notée dans le compte rendu de recette.
  - L’admin du territoire suit l’arrivée (`GET …/communes/:id/arrivee`) sans pouvoir la terminer à la place de la mairie.
