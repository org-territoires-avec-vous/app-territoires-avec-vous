-- Tuile « Services du territoire » par défaut (T26, décision 0057, choix du porteur
-- du 12 décembre 2026) : 13ᵉ tuile de la grille par défaut, rubrique « annuaires ».
UPDATE module SET par_defaut = true, ordre_defaut = 13 WHERE code = 'services';

-- Communes à grille personnalisée : la tuile s’ajoute en fin de grille, visible,
-- si elle n’y est pas déjà et si la grille n’est pas pleine (18 tuiles au plus).
INSERT INTO tuile (territoire_id, commune_id, module, zone, ordre, visible)
SELECT t.territoire_id, t.commune_id, 'services', 'accueil', max(t.ordre) + 1, true
  FROM tuile t
 WHERE t.zone = 'accueil'
 GROUP BY t.territoire_id, t.commune_id
HAVING count(*) < 18 AND NOT bool_or(t.module IS NOT DISTINCT FROM 'services');
