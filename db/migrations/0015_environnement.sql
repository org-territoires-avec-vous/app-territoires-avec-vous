-- =====================================================================
-- T21 — Recette : données fictives uniquement (BT-08 ; décisions 0016 et 0032).
-- L’environnement est écrit au démarrage par le rôle propriétaire
-- (db/preparer.js), jamais par tav_app. En recette, la base refuse tout
-- territoire ou commune qui n’est pas marqué fictif, quel que soit le chemin
-- (import du référentiel, console, script).
-- =====================================================================

CREATE TABLE plateforme_environnement (
  id      boolean PRIMARY KEY DEFAULT true CHECK (id),
  nom     text NOT NULL CHECK (nom IN ('developpement', 'recette', 'production')),
  maj_le  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE plateforme_environnement ENABLE ROW LEVEL SECURITY;
ALTER TABLE plateforme_environnement FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  -- Le propriétaire seul : tav_app n’a aucun droit sur la table.
  EXECUTE format('CREATE POLICY proprietaire ON plateforme_environnement FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;
REVOKE ALL ON plateforme_environnement FROM tav_app;

-- Lu par les déclencheurs et par l’application (sans droit sur la table).
CREATE FUNCTION app.environnement()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT nom FROM plateforme_environnement
$$;
GRANT EXECUTE ON FUNCTION app.environnement() TO tav_app;

CREATE FUNCTION app.refuser_reel_en_recette() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fictif boolean;
BEGIN
  -- Une branche par table : PL/pgSQL résout NEW.<champ> à l’exécution.
  IF TG_TABLE_NAME = 'territoire' THEN fictif := NEW.fictif; ELSE fictif := NEW.fictive; END IF;
  IF app.environnement() = 'recette' AND NOT fictif THEN
    RAISE EXCEPTION 'recette : données fictives uniquement (% non fictif refusé)', TG_TABLE_NAME
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER recette_fictive BEFORE INSERT OR UPDATE ON territoire
  FOR EACH ROW EXECUTE FUNCTION app.refuser_reel_en_recette();
CREATE TRIGGER recette_fictive BEFORE INSERT OR UPDATE ON commune
  FOR EACH ROW EXECUTE FUNCTION app.refuser_reel_en_recette();
