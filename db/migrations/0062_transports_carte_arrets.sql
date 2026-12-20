-- « Voir la carte » dans l’écran Bus et trains (porteur, 20 décembre 2026,
-- décision 0062) : la position de chaque arrêt est rendue aussi autour de la
-- mairie, plus seulement autour d’un point. Ce sont des données publiques
-- (GTFS) : aucune position d’habitant n’est en jeu. Seul le dernier SELECT
-- change par rapport à 0048.
CREATE OR REPLACE FUNCTION app.transports_arrets(p_latitude numeric DEFAULT NULL, p_longitude numeric DEFAULT NULL)
RETURNS TABLE (source text, id text, nom text, train boolean, distance_km numeric, auto boolean, choix boolean, affiche boolean,
               latitude numeric, longitude numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH ici AS (
    SELECT c.id,
           CASE WHEN p_latitude IS NULL OR p_longitude IS NULL THEN c.latitude ELSE p_latitude END AS latitude,
           CASE WHEN p_latitude IS NULL OR p_longitude IS NULL THEN c.longitude ELSE p_longitude END AS longitude,
           (p_latitude IS NOT NULL AND p_longitude IS NOT NULL) AS point
      FROM commune c
     WHERE c.id = app.commune() AND c.territoire_id = app.territoire() AND app.role() IN ('public', 'admin_commune')
  ), a AS (
    SELECT t.source, t.id, t.nom, t.train, t.latitude AS lat, t.longitude AS lon,
           app.distance_km(ici.latitude, ici.longitude, t.latitude, t.longitude) AS d, ici.id AS commune_id, ici.point
      FROM transport_arret t, ici
     WHERE ici.latitude IS NOT NULL AND ici.longitude IS NOT NULL
  ), proches AS (
    SELECT a.*, row_number() OVER (PARTITION BY a.train ORDER BY
             CASE WHEN a.train THEN -(SELECT count(*) FROM transport_depart x WHERE x.source = a.source AND x.arret_id = a.id) ELSE 0 END,
             a.d, a.nom) AS rang
      FROM a WHERE a.d <= 10
  ), choisis AS (
    SELECT p.*, (CASE WHEN p.train THEN p.rang <= 2 ELSE p.d <= (CASE WHEN p.point THEN 3 ELSE 2 END) END) AS auto
      FROM proches p
  )
  SELECT p.source, p.id, p.nom, p.train, round(p.d, 1), p.auto,
         ch.affiche,
         CASE WHEN p.point THEN p.auto ELSE coalesce(ch.affiche, p.auto) END,
         p.lat, p.lon
    FROM choisis p
    LEFT JOIN transport_choix ch ON NOT p.point AND ch.commune_id = p.commune_id AND ch.source = p.source AND ch.arret_id = p.id
   ORDER BY p.train, p.d, p.nom
$$;
