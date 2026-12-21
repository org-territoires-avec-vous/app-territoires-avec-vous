# Musique du film

| Fichier | Titre | Artiste |
|---|---|---|
| `piste-film-mat.m4a` | **à renseigner** | **à renseigner** |

Piste **extraite de la bande son** de `mat-presentation-vertical-musique.mp4`
(version de 120 s du film de MAT), fichier fourni par le porteur le 10 décembre
2026, qui l’a désignée comme la musique à reprendre. Le fichier ne porte ni titre
ni artiste, et cette piste n’est **pas** celle versionnée dans le dépôt de MAT
(`film/musique/funk-down-mk2.mp3`) : son origine n’est documentée nulle part.

⚠️ Extraite d’une vidéo déjà encodée (AAC, environ 110 kb/s), puis réencodée en AAC
160 kb/s par `ajouter-musique.js`. Une **perte de qualité** existe ; à remplacer par le fichier
d’origine dès qu’on l’a retrouvé.

## ⛔ À compléter avant toute diffusion

Ce dépôt garde le fichier, pas le droit de l’utiliser. Avant de diffuser la
version sonore, noter ici :

- Titre et artiste : **à renseigner**
- Source (bibliothèque audio de YouTube, Pixabay, contrat…) : **à renseigner**
- Licence, et le fait qu’elle couvre un film de la communauté de communes : **à renseigner**
- Où la preuve est archivée : **à renseigner**

Une réclamation de droits sur la vidéo d’une collectivité ne se règle pas en
retirant le post.

## Refaire la version sonore

```bash
node film/ajouter-musique.js film/musique/piste-film-mat.m4a --fin=116.5 --reprise=15.5 --fondu=2
# fin et reprise mesurées : la piste finit en fondu dès 117 s ; son corps commence
# vers 15,5 s (introduction plus calme avant). Le raccord est au même niveau sonore
# que le reste (±0,5 dB mesuré).
```

## `pulse-electro.mp3` — film « assemblage » (depuis le 21 décembre 2026)

Fournie par le porteur le 21 décembre 2026 (« Pulse_Électro_1.mp3 »). 169,1 s ; métadonnées : titre « Pulse Électro », artiste « PolarStorage60 ».

| | |
| --- | --- |
| Titre, auteur | Pulse Électro — PolarStorage60 (d’après les métadonnées du fichier) |
| Licence | **libre**, selon le porteur (21 décembre 2026) — garder la preuve (source du téléchargement, conditions) avec le fichier |

Structure mesurée (RMS par seconde) : introduction 0-9 s, montée 9-40 s, silence 43,70-44,10 s, reprise pleine à **44,12 s**, passage calme 79-88 s, fin à 167 s.

```bash
# film de 75,7 s : entrée à 31,57 s, la reprise de 44,12 s tombe sur « Un seul territoire » (T(4) + 0,05)
node film/ajouter-musique.js film/musique/pulse-electro.mp3 --page=assemblage --variante=cinema+constellation+impact --debut=31.57 --entree=0.8 --sortie=2.5
```

## `s4-guitar.mp3` — ancien film « assemblage » (écartée le 21 décembre 2026)

Fournie par le porteur le 19 décembre 2026. 23,3 s, aucune métadonnée.

| | |
| --- | --- |
| Titre, auteur | **à renseigner** |
| Licence | **libre de droits**, selon le porteur (20 décembre 2026) — garder la preuve (source du téléchargement, conditions) avec le fichier |

```bash
# film de 62,1 s : trois passages (0–23 s, puis 1,95–23 s × 2), la fin naturelle tombe sur le logo
node film/ajouter-musique.js film/musique/s4-guitar.mp3 --page=assemblage --fin=23.0 --reprise=1.95 --fondu=1.5 --entree=0.05 --sortie=0.3
```
