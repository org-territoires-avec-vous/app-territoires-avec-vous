-- T06 / BF-13 — Les données officielles d’une commune (issues de geo.api.gouv.fr)
-- ne sont modifiables que par l’import (rôle systeme) ou le super-admin.
-- La politique « ecrire » de commune laisse l’admin du territoire modifier une
-- commune (statut, activation) : ce déclencheur verrouille les colonnes officielles.
CREATE FUNCTION app.verrouiller_donnees_officielles() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF app.role() NOT IN ('systeme', 'super_admin')
     AND (NEW.territoire_id, NEW.code_insee, NEW.nom, NEW.codes_postaux, NEW.population,
          NEW.latitude, NEW.longitude, NEW.departement, NEW.sync_le, NEW.fictive)
         IS DISTINCT FROM
         (OLD.territoire_id, OLD.code_insee, OLD.nom, OLD.codes_postaux, OLD.population,
          OLD.latitude, OLD.longitude, OLD.departement, OLD.sync_le, OLD.fictive)
  THEN
    RAISE EXCEPTION 'données officielles de la commune verrouillées (référentiel)'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER donnees_officielles BEFORE UPDATE ON commune
  FOR EACH ROW EXECUTE FUNCTION app.verrouiller_donnees_officielles();
