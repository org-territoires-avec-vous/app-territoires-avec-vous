# 0086 — « Partager sur Facebook » : l’agent partage, la plateforme ne publie pas

- **Statut** : accepté (demande du porteur, 23 décembre 2026)
- **Contexte** : les mairies veulent retrouver leurs actualités sur leur page Facebook. Publier à leur place (comme MAT) exige une application Meta validée, un jeton par commune à chiffrer et à renouveler, et un sous-traitant hors de l’UE.
- **Décision** :
  - Un bouton **« Partager sur Facebook »** sur chaque publication en ligne de la commune, et proposé en tête de l’onglet juste après la publication. C’est un lien vers la fenêtre de partage de Facebook : l’agent publie avec son compte, sur la page qu’il choisit. « Copier le lien » en repli.
  - Chaque publication a une **page publique** `actualite/<id>` à l’adresse de la commune, rendue par le serveur avec les balises Open Graph (titre, début du texte, première photo, sinon photo puis icône de la commune). Une ancre `#publication-…` n’est jamais transmise au serveur : Facebook n’y verrait que l’accueil.
  - Lue en contexte public de la commune (RLS) : brouillon, programmée, archivée ou d’une autre commune ⇒ 404 « plus en ligne ».
  - Ni script, ni traceur, ni cookie de Facebook, côté habitant comme côté console : rien n’est transmis avant le clic de l’agent.
- **Conséquences** : un geste de plus ; une publication programmée se partage à la main une fois en ligne ; l’encadré ne montre qu’une photo ; archiver ici ne retire pas le post de Facebook. Non proposé dans la console de l’intercommunalité (elle n’a pas d’adresse à elle : ses publications devraient porter celle d’une commune). ⚠️ `facebook.com` injoignable en dev : l’encadré et le choix de la page se vérifient en recette avec une vraie page. Tests : `tests/db/publications.test.js`, `tests/e2e/partage-facebook.test.js`.
