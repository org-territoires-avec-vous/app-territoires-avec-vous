-- =====================================================================
-- Carburants : l’enseigne des stations, lue dans OpenStreetMap (porteur,
-- 13 décembre 2026 ; décision 0058, révisée).
--
-- Le flux officiel ne porte AUCUNE enseigne (leçon de MAT, ADR-0047). Dans
-- OpenStreetMap, une station porte l’identifiant du flux officiel
-- (`ref:FR:prix-carburants`) et sa marque (`brand`) : la correspondance se
-- fait par CET identifiant, jamais par une adresse, un code postal ou une
-- ressemblance de nom. Rien n’est deviné :
--   • une station sans objet OSM, ou dont l’objet n’a pas de marque, reste
--     « Station — adresse, ville » ;
--   • deux objets OSM du même identifiant avec deux marques différentes : aucune ;
--   • le nom saisi par l’intercommunalité (carburant_nom) passe toujours avant.
-- Lecture une fois par jour (les enseignes changent rarement ; règles d’usage
-- du service Overpass), tout ou rien comme les prix : une panne garde les
-- enseignes déjà lues, et la console de l’intercommunalité l’affiche.
-- =====================================================================

ALTER TABLE carburant_station ADD COLUMN enseigne text CHECK (length(btrim(enseigne)) BETWEEN 1 AND 80);

ALTER TABLE carburant_flux
  ADD COLUMN enseignes_le        timestamptz,
  ADD COLUMN enseignes_echec_le  timestamptz,
  ADD COLUMN enseignes_motif     text CHECK (length(enseignes_motif) <= 300),
  ADD COLUMN enseignes           integer CHECK (enseignes >= 0);

-- Départements dont lire les enseignes : ceux des communes servies, au plus
-- une fois toutes les 20 heures, et seulement une fois des stations connues.
CREATE FUNCTION app.carburants_enseignes_a_lire()
RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT btrim(c.departement) FROM commune c
   WHERE c.statut IN ('active', 'en_arrivee') AND c.departement IS NOT NULL AND btrim(c.departement) <> ''
     AND EXISTS (SELECT 1 FROM carburant_station s WHERE s.departement = btrim(c.departement))
     AND NOT EXISTS (SELECT 1 FROM carburant_flux f WHERE f.enseignes_le > now() - interval '20 hours')
   ORDER BY 1
$$;

-- Écrit les enseignes lues pour ces départements : [{ "id": "45160005",
-- "enseigne": "E.Leclerc" }, …]. Une station des départements lus absente de
-- la liste perd son enseigne (l’objet OSM a disparu ou n’a plus de marque).
-- Renvoie le nombre de stations qui ont une enseigne, -1 si occupé.
CREATE FUNCTION app.carburants_enseignes(p_departements text[], p_enseignes jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  n integer;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('tav:carburants:enseignes')) THEN RETURN -1; END IF;
  UPDATE carburant_station s SET enseigne = e.enseigne
    FROM (SELECT DISTINCT ON (x->>'id') x->>'id' AS id, left(btrim(x->>'enseigne'), 80) AS enseigne
            FROM jsonb_array_elements(p_enseignes) x
           WHERE x->>'id' ~ '^[0-9]{6,10}$' AND length(btrim(x->>'enseigne')) BETWEEN 1 AND 80) e
   WHERE s.id = e.id AND s.departement = ANY (p_departements) AND s.enseigne IS DISTINCT FROM e.enseigne;
  UPDATE carburant_station s SET enseigne = NULL
   WHERE s.departement = ANY (p_departements) AND s.enseigne IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_enseignes) x WHERE x->>'id' = s.id);
  SELECT count(*) INTO n FROM carburant_station WHERE departement = ANY (p_departements) AND enseigne IS NOT NULL;
  UPDATE carburant_flux SET enseignes_le = now(), enseignes = n, enseignes_motif = NULL;
  RETURN n;
END $$;

-- Une lecture d’enseignes ratée : on la note, les enseignes restent.
CREATE FUNCTION app.carburants_enseignes_echec(p_motif text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE carburant_flux SET enseignes_echec_le = now(), enseignes_motif = left(p_motif, 300)
$$;

-- Les stations autour d’un point : l’enseigne s’ajoute (type de retour changé).
DROP FUNCTION app.carburants_autour(numeric, numeric);
CREATE FUNCTION app.carburants_autour(p_latitude numeric, p_longitude numeric)
RETURNS TABLE (id text, nom text, enseigne text, adresse text, cp text, ville text, distance_km numeric, prix jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH ici AS (
    SELECT c.id, c.codes_postaux, coalesce(p_latitude, c.latitude) AS lat, coalesce(p_longitude, c.longitude) AS lon,
           coalesce((SELECT rayon_evenements_km FROM commune_preference WHERE commune_id = c.id), 20) AS rayon,
           p_latitude IS NULL AS mairie
      FROM commune c WHERE c.id = app.commune() AND c.territoire_id = app.territoire() AND app.role() = 'public'
  ), s AS (
    SELECT st.*, app.distance_km(ici.lat, ici.lon, st.latitude, st.longitude) AS d, ici.rayon, ici.mairie, ici.codes_postaux
      FROM carburant_station st, ici
  )
  SELECT s.id, n.nom, s.enseigne, s.adresse, s.cp, s.ville, s.d,
         coalesce((SELECT jsonb_agg(jsonb_build_object('carburant', p.carburant, 'prix', p.prix, 'maj', p.maj) ORDER BY p.carburant)
                     FROM carburant_prix p WHERE p.station_id = s.id), '[]'::jsonb)
    FROM s LEFT JOIN carburant_nom n ON n.station_id = s.id AND n.territoire_id = app.territoire()
   WHERE ((s.d IS NOT NULL AND s.d <= s.rayon) OR (s.latitude IS NULL AND s.mairie AND s.cp = ANY (s.codes_postaux)))
     AND EXISTS (SELECT 1 FROM carburant_prix p WHERE p.station_id = s.id)
   ORDER BY s.d NULLS LAST, s.id
   LIMIT 150
$$;

REVOKE EXECUTE ON FUNCTION app.carburants_enseignes_a_lire(), app.carburants_enseignes(text[], jsonb),
  app.carburants_enseignes_echec(text), app.carburants_autour(numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.carburants_enseignes_a_lire(), app.carburants_enseignes(text[], jsonb),
  app.carburants_enseignes_echec(text), app.carburants_autour(numeric, numeric) TO tav_app;
