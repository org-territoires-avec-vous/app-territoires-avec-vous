# 0048 — Installation : une icône par commune, le bandeau de MAT

- **Statut** : accepté (6 décembre 2026)
- **Contexte** : l’application était installable mais rien ne le proposait ; l’iPhone n’avait pas d’icône (il ne lit que du PNG via `apple-touch-icon`), et le logo (WebP sans taille) n’était pas retenu par Android. Le porteur demande si l’icône doit être générique ou propre à la ville.
- **Décision** :
  - **une icône par commune** : chaque commune s’installe comme une application distincte (portée = son adresse, son nom) ; une icône commune les rendrait indiscernables sur un téléphone qui en suit plusieurs. L’icône générique (`public/icone-512.png`, tirée de `icone.svg`) reste le repli ;
  - l’icône est **fabriquée dans le navigateur** à l’envoi du logo (`iconeDepuis`, `public/compression.js`) : PNG 512 × 512, fond blanc, logo dans les 60 % du centre (zone sûre « maskable »). Aucune bibliothèque d’image côté serveur. `commune_identite.icone_media` (FK composite, PNG exigé par la route) ;
  - `GET <commune>/icone.png` : l’icône de la commune (redirection vers le stockage), sinon la générique ; manifeste `icone.png` 512 (`any`, et `maskable` s’il s’agit de celle de la commune), `apple-touch-icon` vers la même adresse, notifications aussi ;
  - **bandeau de MAT** (`#install-banner` → `#bandeau-installation`) : mêmes couleurs, textes selon la plateforme ; « Installer » ouvre l’invite du navigateur s’il en a une, sinon les étapes (iPhone, Android, ordinateur) dans un panneau. ✕ = écarté pour de bon sur l’appareil (`tav_installation_bandeau`, chaîne brute). Écart avec MAT : le bandeau est un `<aside>` nommé (repère de page, axe « region ») ; pas de lien vers une vidéo iOS (MAT renvoie à un fichier absent).
- **Conséquences** : un logo envoyé avant cette version n’a pas d’icône ; la console invite à le renvoyer (en attendant, icône générique et logo proposés au manifeste).
