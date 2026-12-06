-- Signalements et idées à l’identique de MAT (décision 0044).

-- 1. Signalements : chaque commune démarre avec les six catégories de MAT,
-- pictogramme compris ; la mairie les renomme, désactive ou complète depuis la
-- console. Sans destinataire saisi, l’e-mail part à l’adresse de la mairie
-- (fiche commune) : le formulaire est ouvert dès l’activation.
ALTER TABLE signalement_categorie ADD COLUMN icone text CHECK (char_length(icone) <= 16);

DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree_creer ON signalement_categorie FOR INSERT TO %I WITH CHECK (true)', current_user);
END $$;

CREATE FUNCTION app.categories_signalement_mat() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM signalement_categorie WHERE commune_id = NEW.id) THEN
    INSERT INTO signalement_categorie (territoire_id, commune_id, libelle, icone, ordre)
    SELECT NEW.territoire_id, NEW.id, v.libelle, v.icone, v.ordre
      FROM (VALUES ('Voirie', '🛣️', 1), ('Éclairage', '💡', 2), ('Propreté', '🗑️', 3),
                   ('Signalisation', '⚠️', 4), ('Espaces verts', '🌿', 5), ('Bâtiment', '🏛️', 6)) AS v (libelle, icone, ordre);
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION app.categories_signalement_mat() FROM PUBLIC;

CREATE TRIGGER categories_signalement_mat AFTER INSERT ON commune
  FOR EACH ROW EXECUTE FUNCTION app.categories_signalement_mat();

-- Communes déjà créées sans catégorie : même départ.
INSERT INTO signalement_categorie (territoire_id, commune_id, libelle, icone, ordre)
SELECT c.territoire_id, c.id, v.libelle, v.icone, v.ordre
  FROM commune c
 CROSS JOIN (VALUES ('Voirie', '🛣️', 1), ('Éclairage', '💡', 2), ('Propreté', '🗑️', 3),
                    ('Signalisation', '⚠️', 4), ('Espaces verts', '🌿', 5), ('Bâtiment', '🏛️', 6)) AS v (libelle, icone, ordre)
 WHERE NOT EXISTS (SELECT 1 FROM signalement_categorie s WHERE s.commune_id = c.id);

-- La description devient facultative, comme dans MAT.
ALTER TABLE signalement ALTER COLUMN description SET DEFAULT '';

-- 2. Idées : les thèmes de MAT.
ALTER TABLE idee DROP CONSTRAINT idee_categorie_check;
UPDATE idee SET categorie = CASE categorie
  WHEN 'cadre_de_vie' THEN 'voirie' WHEN 'mobilite' THEN 'voirie'
  WHEN 'culture_loisirs' THEN 'animations' WHEN 'solidarite' THEN 'services' ELSE categorie END;
ALTER TABLE idee ADD CONSTRAINT idee_categorie_check
  CHECK (categorie IN ('voirie', 'environnement', 'animations', 'services', 'enfance', 'application', 'autre'));
