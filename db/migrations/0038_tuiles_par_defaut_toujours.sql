-- Tuiles par défaut toujours dans la grille d’une commune (choix du porteur du
-- 13 décembre 2026) : la mairie les masque, elle ne les « ajoute » plus. Les
-- migrations 0030, 0034 et 0037 ne les ajoutaient qu’aux grilles de moins de
-- 18 tuiles : une grille pleine restait sans « Services du territoire »,
-- « Carburants » ou « Bus et trains », proposés alors en « Ajouter une tuile ».
-- Ici, toute tuile par défaut manquante s’ajoute en fin de grille, visible,
-- sans plafond (le plafond passe à 24, tuiles par défaut comprises).
INSERT INTO tuile (territoire_id, commune_id, module, zone, ordre, visible)
SELECT g.territoire_id, g.commune_id, m.code, 'accueil',
       g.dernier + row_number() OVER (PARTITION BY g.commune_id ORDER BY m.ordre_defaut), true
  FROM (SELECT territoire_id, commune_id, max(ordre) AS dernier FROM tuile WHERE zone = 'accueil' GROUP BY territoire_id, commune_id) g
  JOIN module m ON m.par_defaut
 WHERE NOT EXISTS (SELECT 1 FROM tuile t WHERE t.commune_id = g.commune_id AND t.zone = 'accueil' AND t.module = m.code);
