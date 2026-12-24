-- Accueil : la mairie range par catégories (décision 0087).
--   • un lien externe porte sa catégorie (NULL = « Réseaux mairie et
--     citoyens », sa place jusqu’ici) ; une tuile de la plateforme garde celle
--     du référentiel ;
--   • l’ordre des catégories devient celui de leur première tuile.
ALTER TABLE tuile ADD COLUMN rubrique text
  CHECK (rubrique IN ('demarches', 'actualite', 'participer', 'contacts', 'liens', 'utiles', 'annuaires'));
ALTER TABLE tuile ADD CONSTRAINT tuile_rubrique_lien CHECK (rubrique IS NULL OR url IS NOT NULL);

-- Grilles déjà enregistrées : renumérotées dans l’ordre où l’habitant les voyait
-- (ancien ordre fixe des catégories), pour que rien ne bouge sur les accueils.
SELECT set_config('app.role', 'super_admin', true);
UPDATE tuile t SET ordre = r.rang
  FROM (SELECT x.id, row_number() OVER (PARTITION BY x.commune_id
                 ORDER BY array_position(ARRAY['demarches', 'actualite', 'participer', 'contacts', 'liens', 'annuaires'], coalesce(m.rubrique, 'liens')), x.ordre) AS rang
          FROM tuile x LEFT JOIN module m ON m.code = x.module
         WHERE x.zone = 'accueil') r
 WHERE r.id = t.id;
