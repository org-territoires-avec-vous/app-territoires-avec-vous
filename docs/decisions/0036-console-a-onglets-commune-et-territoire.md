# 0036 — Console d’administration à onglets, commune et intercommunalité

- **Statut** : accepté (demande du porteur, 6 décembre 2026) ; complète les décisions 0020 et 0022.
- **Contexte** : les routes `/api/admin` existent (T08 à T20), mais `/admin` ne proposait que l’arrivée et l’anomalie : la mairie et l’intercommunalité n’avaient aucun écran pour publier, répondre ou régler leur application.
- **Décision** :
  - `/admin` devient une **console à onglets** (motif WAI-ARIA *tabs* : flèches, Début, Fin ; l’onglet ouvert est repris de l’adresse `#onglet-…`). Les onglets proposés dépendent du rôle, rendus par le serveur ; chaque onglet charge ses données à sa première ouverture (`public/gestion.js`, module).
  - **Commune** : Actualités (publier, archiver, relayer une publication de l’intercommunalité, agenda iCal (le réglage « bandeau du territoire » a disparu avec le bandeau, 19 décembre 2026)), Signalements (statut, réponse à l’habitant, note interne), Fiche mairie, Apparence (nom, couleur de la palette fermée, tuiles de l’accueil), MEL, Arrivée, Anomalie.
  - **Intercommunalité** : Communes (statut, lien vers l’application, activer, préremplir la fiche, inviter un administrateur), Actualités du territoire (toutes les communes ou certaines, notification, archivage), Déchetteries (fermetures exceptionnelles), Anomalie.
  - Aucune règle métier dans l’interface : le serveur et la base (RLS) revérifient tout.
  - Routes ajoutées : `PUT /api/admin/fiche` (la mairie saisit adresse, téléphone, e-mail, horaires ; état « saisie », que le préremplissage n’écrase plus ; un champ vidé redevient « indisponible »), `GET /api/admin/preferences`, `GET /api/admin/territoire/publications`, `POST /api/admin/territoire/publications/:id/archiver` (journalisé). La liste des communes du territoire porte leur adresse.
- **Conséquences** :
  - Pas encore dans la console : envoi du logo et de la photo (stockage S3 à configurer), modification des horaires d’une déchetterie, catégories de signalement, FAQ et arbre de MEL (les routes existent).
  - Tests : `tests/e2e/console-onglets.test.js` (axe, texte ≥ 16 px, cibles ≥ 44 px), `tests/fiche-saisie.test.js`, registre d’accès (`tests/db/acces.test.js`).
