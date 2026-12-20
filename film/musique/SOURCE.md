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

## `s4-guitar.mp3` — film « assemblage »

Fournie par le porteur le 19 décembre 2026. 23,3 s, aucune métadonnée.

| | |
| --- | --- |
| Titre, auteur | **à renseigner** |
| Licence | **libre de droits**, selon le porteur (20 décembre 2026) — garder la preuve (source du téléchargement, conditions) avec le fichier |

```bash
# film de 62,1 s : trois passages (0–23 s, puis 1,95–23 s × 2), la fin naturelle tombe sur le logo
node film/ajouter-musique.js film/musique/s4-guitar.mp3 --page=assemblage --fin=23.0 --reprise=1.95 --fondu=1.5 --entree=0.05 --sortie=0.3
```
