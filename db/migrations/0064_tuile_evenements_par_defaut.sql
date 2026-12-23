-- Tuile « Événements » par défaut (demande du porteur, 23 décembre 2026 ;
-- décision 0072 révisée) : 15ᵉ de l’ordre, après « Marchés », dans la même
-- rubrique. La mairie peut la masquer, elle ne la retire pas.
UPDATE module SET par_defaut = true, ordre_defaut = 15 WHERE code = 'sorties';

-- Grilles déjà enregistrées : la tuile s’ajoute en fin de grille, visible, si
-- elle n’y est pas (une tuile déjà posée, même masquée, garde son réglage).
SELECT set_config('app.role', 'super_admin', true);
INSERT INTO tuile (territoire_id, commune_id, module, zone, ordre, visible)
SELECT t.territoire_id, t.commune_id, 'sorties', 'accueil', max(t.ordre) + 1, true
  FROM tuile t
 WHERE t.zone = 'accueil'
 GROUP BY t.territoire_id, t.commune_id
HAVING NOT bool_or(t.module IS NOT DISTINCT FROM 'sorties');
