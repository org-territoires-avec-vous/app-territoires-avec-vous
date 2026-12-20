-- =====================================================================
-- Rayon par défaut à 15 km, et carte des stations (porteur, 13 décembre 2026).
--
-- • « 20 km c’est trop » : le rayon par défaut passe à 15 km. C’est le seul
--   réglage de la commune pour l’agenda (« Autour de nous ») ET les carburants
--   (décision 0058). Les communes restées à 20 km — la valeur par défaut
--   jusqu’ici, aucune mairie du pilote ne l’ayant choisie — passent à 15 km ;
--   une mairie peut toujours régler 20 km (ou 5 à 50) dans sa console.
-- • Bouton « Voir la carte » de l’écran Carburants : la fonction rend la
--   position de chaque station (donnée publique du flux) et le point autour
--   duquel on cherche (mairie, ou position arrondie de « Autour de moi »,
--   qui n’est toujours écrite nulle part).
-- =====================================================================

ALTER TABLE commune_preference ALTER COLUMN rayon_evenements_km SET DEFAULT 15;
UPDATE commune_preference SET rayon_evenements_km = 15 WHERE rayon_evenements_km = 20;

DROP FUNCTION app.carburants_autour(numeric, numeric);
CREATE FUNCTION app.carburants_autour(p_latitude numeric, p_longitude numeric)
RETURNS TABLE (id text, nom text, enseigne text, adresse text, cp text, ville text, latitude numeric, longitude numeric,
               distance_km numeric, prix jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH ici AS (
    SELECT c.id, c.codes_postaux, coalesce(p_latitude, c.latitude) AS lat, coalesce(p_longitude, c.longitude) AS lon,
           coalesce((SELECT rayon_evenements_km FROM commune_preference WHERE commune_id = c.id), 15) AS rayon,
           p_latitude IS NULL AS mairie
      FROM commune c WHERE c.id = app.commune() AND c.territoire_id = app.territoire() AND app.role() = 'public'
  ), s AS (
    SELECT st.*, app.distance_km(ici.lat, ici.lon, st.latitude, st.longitude) AS d, ici.rayon, ici.mairie, ici.codes_postaux
      FROM carburant_station st, ici
  )
  SELECT s.id, n.nom, s.enseigne, s.adresse, s.cp, s.ville, s.latitude, s.longitude, s.d,
         coalesce((SELECT jsonb_agg(jsonb_build_object('carburant', p.carburant, 'prix', p.prix, 'maj', p.maj) ORDER BY p.carburant)
                     FROM carburant_prix p WHERE p.station_id = s.id), '[]'::jsonb)
    FROM s LEFT JOIN carburant_nom n ON n.station_id = s.id AND n.territoire_id = app.territoire()
   WHERE ((s.d IS NOT NULL AND s.d <= s.rayon) OR (s.latitude IS NULL AND s.mairie AND s.cp = ANY (s.codes_postaux)))
     AND EXISTS (SELECT 1 FROM carburant_prix p WHERE p.station_id = s.id)
   ORDER BY s.d NULLS LAST, s.id
   LIMIT 150
$$;
REVOKE EXECUTE ON FUNCTION app.carburants_autour(numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.carburants_autour(numeric, numeric) TO tav_app;
