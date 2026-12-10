# Musique du film

| Fichier | Titre | Artiste (étiquettes du fichier) |
|---|---|---|
| `funk-down-mk2.mp3` | Funk Down | MK2 |

Piste reprise du film de MAT (`mairie-mezieres/app-mezieres`, `film/musique/`),
où elle a été **fournie par la mairie de Mézières-lez-Cléry** le 19 septembre 2026.
Choisie par le porteur pour ce film le 10 décembre 2026.

## ⛔ À vérifier avant toute diffusion

La preuve de licence ne vit pas dans ce dépôt (ni dans celui de MAT) : elle est
conservée par la mairie de Mézières. Avant de diffuser la version sonore du film,
**retrouver cette preuve et vérifier qu’elle couvre aussi ce projet** — une
licence de bibliothèque est accordée à qui télécharge le morceau, pour ses
propres vidéos : si c’est la mairie, un film de la communauté de communes n’est
pas forcément couvert. Noter ici la source et l’emplacement de la preuve.

- Source (bibliothèque, contrat…) : **à renseigner**
- Preuve archivée par : **à renseigner**

## Refaire la version sonore

```bash
node film/ajouter-musique.js film/musique/funk-down-mk2.mp3 --fin=115 --reprise=10 --fondu=2
# fin et reprise mesurées : la piste finit en fondu dès 116 s et monte de 0 à 10 s ;
# bouclée telle quelle, le raccord s’entendait comme un creux de 4 à 8 dB.
```
