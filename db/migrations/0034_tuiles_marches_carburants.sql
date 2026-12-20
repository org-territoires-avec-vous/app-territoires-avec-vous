-- Tuiles « Marchés » et « Carburants » par défaut (T27, T29, décisions 0057 et
-- 0058 ; choix du porteur du 13 décembre 2026) : 14ᵉ et 15ᵉ tuiles de la grille
-- par défaut. La mairie peut les masquer depuis sa console.
UPDATE module SET par_defaut = true, ordre_defaut = 14 WHERE code = 'marches';
UPDATE module SET par_defaut = true, ordre_defaut = 15 WHERE code = 'carburants';

-- Communes à grille personnalisée : chaque tuile s’ajoute en fin de grille,
-- visible, si elle n’y est pas déjà et si la grille n’est pas pleine (18 au plus).
INSERT INTO tuile (territoire_id, commune_id, module, zone, ordre, visible)
SELECT t.territoire_id, t.commune_id, 'marches', 'accueil', max(t.ordre) + 1, true
  FROM tuile t
 WHERE t.zone = 'accueil'
 GROUP BY t.territoire_id, t.commune_id
HAVING count(*) < 18 AND NOT bool_or(t.module IS NOT DISTINCT FROM 'marches');

INSERT INTO tuile (territoire_id, commune_id, module, zone, ordre, visible)
SELECT t.territoire_id, t.commune_id, 'carburants', 'accueil', max(t.ordre) + 1, true
  FROM tuile t
 WHERE t.zone = 'accueil'
 GROUP BY t.territoire_id, t.commune_id
HAVING count(*) < 18 AND NOT bool_or(t.module IS NOT DISTINCT FROM 'carburants');
