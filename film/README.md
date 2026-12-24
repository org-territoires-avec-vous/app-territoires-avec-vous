# Film de présentation — Territoire avec vous

Un film muet de 2 min 20 (140 s), en 16:9 (1920 × 1080), destiné aux maires des 25 communes de la
CC des Terres du Val de Loire et à sa présidente. Il montre l’interconnexion
habitant – mairie – comcom, la simplicité côté mairie, les garanties et le déploiement.

**La page est le film.** Pas de montage, pas de banque d’images : tout est dessiné
en HTML, CSS et SVG, puis photographié image par image.

| Fichier | Rôle |
|---|---|
| `presentation.html` | Le film. Page autonome, aucune requête réseau. |
| `rendre-video.js` | Rendu : `presentation.html` → MP4 H.264 + affiche JPEG. |
| `planche.js` | Relecture rapide : quelques images fixes, sans encoder. |
| `integrer-police.js` | Intègre Nunito (police de l’application) en base64 dans la page. |
| `logo-reference.png` | Le logo fourni par le porteur. Le film le **redessine** (scène 11), il ne l’affiche pas. |
| `sortie/` | MP4, affiche, planches. Ignoré par git : ça se régénère. |

## Lancer un rendu

```bash
npm ci                               # playwright (déjà en devDependency)
node film/rendre-video.js            # ~5-6 min : 4 200 images puis encodage
#   → film/sortie/tav-presentation-16x9.mp4
#   → film/sortie/tav-presentation-16x9-affiche.jpg

node film/rendre-video.js --de=43 --a=63   # un extrait (scène 5), pour relire vite
node film/planche.js 33.5 58 119           # images fixes, en quelques secondes
```

Il faut un **ffmpeg compilé avec libx264** (`apt-get install ffmpeg`, ou
`FFMPEG_PATH=/chemin/ffmpeg`). Celui livré avec Playwright ne fait que du VP8/WebM :
le fichier ne s’ouvrirait ni sur un iPhone ni dans un message. Le script le
vérifie avant de commencer.

Aperçu sans rien encoder : ouvrir `film/presentation.html` dans un navigateur. Il
joue en boucle ; Espace = pause, ← / → = 5 s. `?t=58` fige l’image à 58 s.

## Version avec musique

```bash
node film/ajouter-musique.js film/musique/<piste>.mp3
#   → film/sortie/tav-presentation-16x9-musique.mp4 (image copiée, non réencodée)
```

La piste est posée **en boucle**, avec un fondu enchaîné à chaque raccord, puis
normalisée, avec un fondu d’entrée et un fondu de sortie. Le film muet reste la
référence.

⛔ **Aucune piste sans licence écrite**, consignée dans `film/musique/SOURCE.md`
(titre, auteur, source, licence, où la preuve est archivée). Un titre du
commerce enregistré depuis une application de streaming **n’a pas** cette
licence : l’abonnement permet d’écouter, pas de mettre la musique sur une vidéo
diffusée ou projetée. Une réclamation sur la vidéo d’une collectivité ne se règle
pas en retirant le post. Sources sûres : bibliothèque audio de YouTube, Pixabay
Music, Free Music Archive (CC-BY, crédit à afficher), ou une licence achetée.

## Où se règle quoi

- **Durées et ordre des scènes** : la table `SCENES` en tête du script de
  `presentation.html`. `filmDuree` en est la **somme**. Pour caler le film sur une
  durée cible, on lit cette somme ; aucun instant absolu n’est écrit ailleurs.
  Rallonger une scène décale proprement toutes les suivantes.
- **Transitions** : le champ `entree` de chaque scène (`fondu`, `volet`, `lame`),
  durée `TRANSITION`.
- **Textes** : dans le HTML, une `<section class="couche">` par scène.
- **Instants internes à une scène** (tel texte apparaît à 1,2 s) : dans la fonction
  `RENDUS[n]` de la scène, en temps **local**.
- **Format** : table `GEO` dans la page (géométrie) et table `FORMATS` dans
  `rendre-video.js` (taille, `crf`, plafond de poids). Un second format (vertical)
  s’ajoute par `?format=…` : une entrée dans chaque table et des règles CSS sous
  `html.format-…`, **sans** toucher aux scènes, aux durées ni aux textes.
- **Poids** : `crf` par format. Le 16:9 se projette, donc `crf 18` sans plafond.
  Un format envoyé par message (WhatsApp refuse au-delà d’environ 16 Mo) aurait
  un `crf` plus élevé et `plafondMo: 16` ; le rendu échoue s’il le dépasse.
  **Après chaque rallonge, vérifier le poids**, pas seulement la durée : le script
  l’affiche à la fin.

## Pièges évités

- ⛔ **Aucune animation CSS, aucun `@keyframes`, aucune transition, aucun
  `setInterval`.** Tout mouvement est une fonction pure de `t`, calculée dans
  `filmSeek`. Une animation CSS ne bougerait pas entre deux captures, et
  `prefers-reduced-motion` la neutraliserait : la page resterait figée **sans
  erreur**. `rendre-video.js` refuse de rendre s’il en trouve une, rend **exprès**
  sous `reducedMotion: 'reduce'`, et vérifie que deux instants différents donnent
  deux images différentes.
- **Images par un tuyau** (`-f image2pipe`), jamais sur le disque : 120 s × 30 i/s
  en PNG, c’est plus de 2 Go de fichiers temporaires. Le script attend ffmpeg
  quand il n’avale plus (contre-pression), au lieu d’empiler en mémoire.
- **`-pix_fmt yuv420p`** : sans lui, le fichier ne s’ouvre pas sur la moitié des
  téléphones, et QuickTime affiche un écran noir. `-movflags +faststart` : la
  lecture démarre avant la fin du téléchargement.
- **Police intégrée en base64** : Chromium refuse une police chargée en `file://`
  depuis une page en `file://`. Le film partirait en police système, sans erreur.
  Le rendu vérifie que Nunito est chargée.
- **Aucune requête réseau** : le rendu refuse et liste toute requête autre que la
  page elle-même.
- **Le doigt touche le bon bouton** : ses cibles sont mesurées dans le DOM
  (`centreDe`, par `offsetLeft`/`offsetTop`, insensibles aux transformations),
  pas recopiées à la main.

## ⛔ Ce que le film affirme, et d’où ça vient

Rien n’est inventé. Toute nouvelle affirmation doit avoir une source ici.

| Affirmation | Source |
|---|---|
| 25 communes, leurs noms | Porteur, 9 décembre 2026 |
| 0 vraie application citoyenne · 1 signalement en ligne · 6 panneaux d’affichage payants · 4 sans site | Étude des sites communaux (expression de besoin) + porteur |
| Tuiles d’accueil, six catégories de signalement | BF-26 ; migration `0021` |
| Scène 5, « construit » : actualités et notifications, agenda, signaler, boîte à idées, MEL, Ma mairie, météo et alertes, déchets, urbanisme, village en 3D, « Je viens d’emménager », urgences, personnalisation, version bureau, installable | Décisions 0022, 0054, 0014/0044, 0040, 0027, 0051, 0024/0043, 0055, 0026, 0049, 0035, 0046, 0029, 0048 |
| Scène 5, « bientôt » : sondages, documents officiels, associations, entreprises, carburants, transports, randonnées | Écrans « à venir » (décision 0034), tuiles de phase 2 (BF-27). ⛔ Réservation de salles **absente** : phase 3, conditionnelle. **Revoir cette scène quand l’un d’eux ouvre.** |
| Signalement sans compte, e-mail à la mairie, réponse en notification | BF-11, BF-54, décision 0014 |
| Canal de la comcom distinct, alertes partout | BF-06, décision 0012 |
| Données renseignées au code INSEE | BF-30 |
| Agenda du territoire, changer de commune sans réinstaller | BF-31, BF-35, décisions 0037 et 0054 |
| ~1 h de formulaire, 2 admins, lien par e-mail | BF-61, décision 0006 |
| Données des habitants hébergées en France | Décision 0053 (ce qui reste hors de France ne porte aucune donnée d’habitant) |
| IA française | Porteur (Mistral) — **sans nom ni logo d’éditeur** |
| Moins de 1 000 € par an pour tout le territoire | Porteur, 9 décembre 2026 |
| Toutes les communes en ligne en moins de 30 jours | Porteur, 9 décembre 2026 |

**Aucun logo de tiers, aucune mention de soutien, de label ou de partenariat**
(ni CCTVL, ni éditeur, ni prix reçu par MAT) sans accord écrit du porteur. Dire
qu’on utilise un outil et dire qu’on est approuvé par son éditeur sont deux
affirmations différentes. Les sources de données (Météo-France, Géoportail…) ne
sont donc pas nommées.

Les représentations sont **abstraites** et le disent : la constellation de la
scène 1 n’est pas une carte (une commune mal placée se verrait), les couleurs
des communes sont « choisies pour l’illustration », les lettres dans les
pastilles ne sont pas des blasons, et les cartes d’agenda n’ont pas de titre (un
titre inventé sous le nom d’une vraie commune se lirait comme une annonce : leçon
du film de MAT, ADR-0050 de `app-mezieres`).

## Second film : l’assemblage (`assemblage.html`, 9:16, 4:5 et 16:9, 75,7 s)

Deux formats d’une même page, par la table `GEO` (`?format=9x16`, défaut, pour le téléphone ; `?format=16x9` pour l’ordinateur et la projection) : la table place la carte, la caméra de la marche, le téléphone, les cartes de fonctions et le logo ; les légendes se règlent en CSS sous `.format-16x9`. En 16:9, la carte s’assemble au centre, puis la marche passe à gauche et le téléphone à droite.

```bash
node film/rendre-video.js --page=assemblage --format=4x5     # → sortie/tav-assemblage-4x5.mp4 (fil Instagram / Facebook / LinkedIn, plafond 16 Mo)
node film/rendre-video.js --page=assemblage --format=16x9    # → sortie/tav-assemblage-16x9.mp4 (crf 20, pas de plafond)
node film/ajouter-musique.js film/musique/s4-guitar.mp3 --page=assemblage --format=16x9 --fin=23.0 --reprise=1.95 --fondu=1.5 --entree=0.05 --sortie=0.3
node film/planche.js --page=assemblage --format=16x9 9.5 24 46   # images fixes de contrôle
```

Les 25 communes arrivent une à une et s’emboîtent jusqu’à former le territoire ; un habitant part de Mézières-lez-Cléry et chemine jusqu’à Beauce la Romaine, chaque commune traversée envoyant son flux vers l’application ; puis le logo se dessine. Même architecture que le premier film (page = film, `filmSeek(t)` pur, aucune animation CSS).

```bash
# 1. contours (une fois) : DEUX fichiers, la CCTVL est à cheval sur le Loiret et le Loir-et-Cher
#    (Beauce la Romaine, Binas, Saint-Laurent-des-Bois, Villermain sont dans le 41)
node film/communes-svg.js communes-45.geojson communes-41.geojson   # → film/donnees/communes-cctvl.json + injection
node film/integrer-police.js
node film/planche.js --page=assemblage 1 3 7 12.4 16 23         # images fixes de contrôle
node film/rendre-video.js --page=assemblage                      # → sortie/tav-assemblage-9x16.mp4 (crf 22, plafond 16 Mo)
node film/ajouter-musique.js film/musique/s4-guitar.mp3 --page=assemblage --fin=23.0 --reprise=1.95 --fondu=1.5 --entree=0.05 --sortie=0.3
```

| # | Durée | Ce qu’on voit | Ce qu’on lit |
| --- | --- | --- | --- |
| 1 | 2,2 s | La première commune arrive et se verrouille (éclair, secousse) | son nom, « 1 / 25 » |
| 2 | 8,0 s | Les 24 autres, de plus en plus vite | le nom de la dernière, le compteur |
| 3 | 2,3 s | Une onde de lumière ouest → est | « 25 communes » |
| 4 | 3,3 s | Les couleurs se fondent en un dégradé, les frontières s’effacent | « Un seul territoire. » |
| 5 | 2,5 s | Plongée sur Mézières-lez-Cléry ; le téléphone (l’application de Mézières) monte | « Mézières-lez-Cléry », carte « Ma commune » |
| 6 | 14,4 s | Le marcheur sillonne : Mézières → Cléry-Saint-André → Dry → Meung-sur-Loire → Huisseau-sur-Mauves → Coulmiers → Charsonville → Beauce la Romaine. Chaque commune traversée s’allume et envoie un flux de particules vers le téléphone | le nom de la commune ; une carte par commune (voir ci-dessous) |
| 7 | 3,5 s | Plan large : les 25 communes se soulèvent en vague et envoient toutes leur flux | « Tout le territoire, dans votre poche. » (validée par le porteur le 20 décembre 2026) |
| 8 | 18,4 s | Quatre vagues de fonctions jaillissent du téléphone, se posent en deux colonnes, puis s’envolent | « Tout ce qu’il y a dedans » ; Au quotidien, Se déplacer, Vivre ensemble, Pour la mairie |
| 9 | 7,5 s | Le logo se dessine | — |

**Scène 8 — chaque fonction et sa source** (fusionnée sur `main` au 20 décembre 2026 ; ⛔ rien de « bientôt », rien de chiffré) :

| Fonction | Décision |
| --- | --- |
| Actualités (commune, intercommunalité, notifications) | 0022, 0037 |
| Agenda du territoire | 0054 |
| Événements (sorties autour de nous) | 0072 |
| Marchés | 0057, 0067 |
| Météo et alertes ; Eau | 0024, 0043 ; 0069 |
| Déchets (ma déchetterie) | 0025, 0047, 0055 |
| Urgences | 0046 |
| Bus et trains ; Info trafic | 0062 ; 0063 |
| Carburants | 0058 |
| Autour de moi (position jamais enregistrée) | 0075 |
| Mon village en 3D ; Urbanisme | 0049 ; 0013, 0026 |
| Signaler partout sur le territoire ; Transmettre à l’intercommunalité | 0056 (T24, T25) |
| Boîte à idées ; Vue générale | 0040 ; 0076 |
| MEL | 0008, 0027, 0060 |
| Conseil municipal | 0070 |
| Associations, Entreprises | 0068 |
| Je viens d’emménager ; Personnalisation | 0035 |
| Publier (photos, vidéo, notification) | 0022, 0041 |
| Mutualiser (services, marchés, questions de MEL) | 0057 |
| Espace élus (code à usage unique) | 0061 |
| Installable ; Version bureau | 0048 ; 0074 |

- **Mise en scène de la marche (plan « drone »)** : la carte se couche en 3D (`perspective` + `rotateX` posés par `filmSeek` sur `#plan`, jamais de transition) ; la commune où l’on entre se **soulève** (tranches empilées = flancs), lance une onde de choc et un faisceau de lumière, et son flux part en comètes vers le téléphone, qui s’illumine à l’arrivée ; une épingle de localisation marque la position, une traînée lumineuse le chemin parcouru.
- ⚠️ Ce qui est dans l’air (épingle, faisceaux, flux) se place en relisant la **matrice appliquée par le navigateur** (`DOMMatrix` de `getComputedStyle(#plan).transform`) : refaire la perspective à la main divergerait du rendu.
- ⚠️ `#sol{overflow:visible}` : basculée, la carte déborde de son SVG, qui la coupait net.
- **Trajet** : chaque étape est **limitrophe** de la précédente — `passage()` lève une erreur si deux communes ne se touchent pas sur les contours.
- **Cartes du téléphone : uniquement des fonctions qui existent**, sans aucun contenu (ni fête, ni date) : Ma commune, Agenda du territoire et Autour de nous (décision 0054), Commune suivie et Changer de commune (0037), Météo et vigilance (0024, 0043), Déchetteries (0025), Intercommunalité (0037).
- ⛔ **L’application ne localise pas l’habitant** (aucune adresse ni position demandée) : le film ne dit jamais « vous êtes ici » ; il montre que l’information de chaque commune arrive dans la même application. Montrer une localisation serait annoncer une fonction qui n’existe pas.

- Les **contours ne se retouchent pas à la main** : ce sont ceux de l’IGN, chaque maire connaît les siens. Loiret : `geo.api.gouv.fr` (fichier fourni par le porteur) ; Loir-et-Cher : `gregoiredavid/france-geojson` (d’après IGN ADMIN EXPRESS, licence ouverte Etalab), `geo.api.gouv.fr` étant injoignable depuis l’environnement de dev.
- ⚠️ Le marqueur d’injection est `const DONNEES = /*COMMUNES*/…/*FIN*/` : un marqueur nu a d’abord été écrit dans le commentaire d’en-tête, qui le cite.
- Musique : `pulse-electro.mp3` (169 s, aucune boucle). Le film y entre à **31,57 s** (`--debut`) : la montée accompagne l’assemblage, le silence de 43,7 s tombe sur l’onde, la reprise de 44,12 s sur « Un seul territoire », le passage calme (79-88 s de la piste) sur les fonctions. `s4-guitar.mp3`, trop courte, a été écartée par le porteur.
- **Scène 8 : 32 s**, 8 s par vague, une carte toutes les 0,45 s puis au moins 3 s de lecture. À 18,4 s, on n’avait pas le temps de lire (porteur, 21 décembre 2026).

### Variantes de mise en scène (`?variante=` / `--variante=`)

Essais pour chercher l’effet le plus fort, sur le même film : même durée, mêmes
scènes, même musique (aucune variante ne décale le temps au-delà de la dernière
pièce). Elles se cumulent avec `+`.

| Variante | Ce qu’elle ajoute |
| --- | --- |
| `cinema` | bandes noires, bascule 3D et légère rotation dès l’assemblage, ralenti + éclair sur la dernière pièce (la seconde gagnée est reprise sur la scène 2 : au-delà, temps réel = temps interne) |
| `constellation` | ciel étoilé, réseau reliant chaque commune à ses trois voisines, parcouru d’impulsions |
| `impact` | mots qui claquent (« 25 communes », « 1 territoire », « 25 reliées »), zoom de choc et tremblement |
| `generique` | **territoire imaginaire**, pour toute intercommunalité : cellules de Voronoï à graine fixe (même carte à chaque rendu), frontières ondulées, aucun nom, aucun nombre, aucun contour réel. Marche de 8 cellules voisines d’ouest en est ; légendes « Ma commune », « Commune voisine », « Vos communes », « Toutes reliées » ; téléphone « Ma commune » |

```bash
node film/rendre-video.js --page=assemblage --format=9x16 --variante=cinema+constellation+impact
node film/ajouter-musique.js --page=assemblage --format=9x16 --variante=cinema+constellation+impact \
  --fin=23.0 --reprise=1.95 --fondu=1.5 --entree=0.05 --sortie=0.3
node film/planche.js --page=assemblage --variante=impact 10.4 36
```

Les mots d’`impact` ne reprennent que des faits déjà dans le film (25 communes, un
territoire). Avec `generique`, plus aucun nombre : « Vos communes », « 1 territoire »,
« Toutes reliées » — le nombre de communes change d’une intercommunalité à l’autre. Le zoom et le tremblement portent sur `#sol`, jamais sur `#plan`, qui
tient la bascule 3D et sert à projeter les points de la carte.
