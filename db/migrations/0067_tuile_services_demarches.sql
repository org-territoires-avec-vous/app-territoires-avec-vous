-- « Services du territoire » passe dans « Démarches et services » (demande du
-- porteur, 26 décembre 2026 ; décisions 0057 et 0087 révisées). Toujours une
-- tuile par défaut ; une mairie qui l’a masquée garde son réglage.
UPDATE module SET rubrique = 'demarches' WHERE code = 'services';

-- Grilles déjà enregistrées : la tuile passe à la fin de sa nouvelle catégorie,
-- et l’ordre des catégories choisi par la mairie ne bouge pas (le rang d’une
-- catégorie se lit sans la tuile déplacée).
SELECT set_config('app.role', 'super_admin', true);
WITH g AS (
  SELECT x.id, x.commune_id, x.ordre, coalesce(x.module = 'services', false) AS deplacee,
         coalesce(x.rubrique, m.rubrique, 'liens') AS rubrique
    FROM tuile x LEFT JOIN module m ON m.code = x.module
   WHERE x.zone = 'accueil'
), c AS (
  SELECT g.*, coalesce(min(ordre) FILTER (WHERE NOT deplacee) OVER (PARTITION BY commune_id, rubrique), ordre) AS place FROM g
), r AS (
  SELECT id, row_number() OVER (PARTITION BY commune_id ORDER BY place, deplacee, ordre) AS rang FROM c
)
UPDATE tuile t SET ordre = r.rang FROM r WHERE r.id = t.id;
