# 0052 — Écrans en panneau plein écran, comme MAT

- **Statut** : accepté (7 décembre 2026)
- **Contexte** : le porteur compare la météo de MAT (panneau qui recouvre la page) et celle de TAV (écran posé dans la page, sous le bandeau de la commune et un bouton « Retour à l’accueil ») : l’espace est perdu. Ce n’était pas un choix : un reste du premier squelette (décision 0033), jamais confronté à MAT, donc un écart non validé. Le porteur demande « comme MAT ».
- **Décision** : chaque écran (`.ecran`), une fois ouvert par son adresse `#rubrique`, devient le panneau de MAT (`.ov` / `.panel` de `css/mat.css`) :
  - voile vert sombre flouté sur la page ; panneau fixe qui monte du bas, de 4 vh sous le haut de l’écran jusqu’en bas, **520 px au plus**, centré (au bureau aussi, comme MAT) ; coins de 24 px en haut ; défilement **dans** le panneau, la page derrière ne bouge pas ;
  - l’en-tête en héros (décision 0051) reste collé en haut pendant le défilement ;
  - la croix est le lien « Retour à l’accueil » restylé (même nom accessible, même adresse `#`) : rien à réapprendre pour la navigation, le bouton retour du téléphone ferme aussi (historique des ancres) ; **Échap** ferme, sauf si une fenêtre (`dialog`) est ouverte par-dessus — elle se ferme d’abord seule ;
  - le panneau porte `role="dialog"`, `aria-modal="true"` et le titre comme nom ; le reste du `body` (en-tête, bandeau d’installation, pied de page) est **inerte** tant qu’il est ouvert ; à la fermeture, le focus revient à la tuile d’origine (inchangé).
  - Sans JavaScript, rien ne change : les écrans restent dans la page.
- **Contrôle** : `tests/e2e/accueil.test.js` vérifie, aux deux largeurs, position fixe, `role`/`aria-modal`, en-tête inerte, fermeture par Échap ; axe et le contrôle « ton sur ton » passent sur les panneaux.
- **Conséquences** : un nouvel écran est un panneau sans rien faire de plus. Une fenêtre ouverte depuis un écran (carte 3D, personnalisation) passe par `showModal()` : elle est au-dessus du panneau.
