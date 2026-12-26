-- « Services du territoire » affichée dans toutes les communes (demande du
-- porteur, 26 décembre 2026) : elle était masquée ou absente dans des grilles
-- enregistrées. Une seule fois : une mairie peut la masquer de nouveau ensuite.
SELECT set_config('app.role', 'super_admin', true);
UPDATE tuile SET visible = true WHERE module = 'services' AND zone = 'accueil' AND NOT visible;
INSERT INTO tuile (territoire_id, commune_id, module, zone, ordre, visible)
SELECT t.territoire_id, t.commune_id, 'services', 'accueil', max(t.ordre) + 1, true
  FROM tuile t
 WHERE t.zone = 'accueil'
 GROUP BY t.territoire_id, t.commune_id
HAVING NOT bool_or(t.module IS NOT DISTINCT FROM 'services');
