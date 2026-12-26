-- =====================================================================
-- Mesures techniques de l’onglet Supervision (décision 0092).
-- Deux tables de la plateforme, sans donnée communale ni personnelle :
-- lues et écrites dans le seul contexte super-admin.
-- =====================================================================

-- Un relevé par jour (heure de Paris) : la taille d’aujourd’hui ne dit rien de la tendance.
CREATE TABLE releve_technique (
  jour            date PRIMARY KEY,
  base_octets     bigint NOT NULL CHECK (base_octets > 0),
  fichiers_octets bigint NOT NULL CHECK (fichiers_octets >= 0),
  fichiers_nombre integer NOT NULL CHECK (fichiers_nombre >= 0)
);

-- Une ligne par sauvegarde VÉRIFIÉE (restaurée et comptée), notée par
-- scripts/noter-sauvegarde.js à la fin du passage.
CREATE TABLE sauvegarde (
  id     bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  le     timestamptz NOT NULL DEFAULT now(),
  lignes bigint NOT NULL CHECK (lignes > 0)
);
CREATE INDEX ON sauvegarde (le DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['releve_technique', 'sauvegarde'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY super_lire ON %I FOR SELECT USING (app.role() = ''super_admin'')', t);
    EXECUTE format('CREATE POLICY super_ajouter ON %I FOR INSERT WITH CHECK (app.role() = ''super_admin'')', t);
  END LOOP;
END $$;

-- L’application relève ; elle ne fait que lire les sauvegardes (notées par le propriétaire).
GRANT SELECT, INSERT ON releve_technique TO tav_app;
GRANT SELECT ON sauvegarde TO tav_app;
