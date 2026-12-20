-- =====================================================================
-- Bus et trains : « Autour de moi » (porteur, 14 décembre 2026), comme les
-- carburants (décision 0058) ; et libellé SNCF sans les TGV, qui ne
-- desservent aucune gare du territoire.
--
-- La position du téléphone arrive ARRONDIE à deux décimales (≈ 1 km), jamais
-- enregistrée. Autour d’un point, le choix est l’automatique (la mairie
-- n’affine que les arrêts autour de SA mairie) : arrêts de car à 3 km au plus
-- du point arrondi — le navigateur, qui connaît la position exacte, recalcule
-- la distance et ne garde que ceux à 2 km au plus — et les deux gares les
-- mieux desservies à 10 km au plus. Seuls les arrêts déjà lus (12 km autour
-- des mairies servies) peuvent être proposés.
-- =====================================================================

UPDATE transport_source SET libelle = 'SNCF — TER et Intercités' WHERE id = 'sncf';

DROP FUNCTION app.transports_trafic();
DROP FUNCTION app.transports_departs(date, date);
DROP FUNCTION app.transports_arrets();

-- Sans point : la commune du contexte, comme avant (choix de la mairie
-- compris). Avec un point : l’automatique autour du point, sans choix.
CREATE FUNCTION app.transports_arrets(p_latitude numeric DEFAULT NULL, p_longitude numeric DEFAULT NULL)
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
         CASE WHEN p.point THEN p.lat END, CASE WHEN p.point THEN p.lon END
    FROM choisis p
    LEFT JOIN transport_choix ch ON NOT p.point AND ch.commune_id = p.commune_id AND ch.source = p.source AND ch.arret_id = p.id
   ORDER BY p.train, p.d, p.nom
$$;

CREATE FUNCTION app.transports_departs(p_du date, p_au date, p_latitude numeric DEFAULT NULL, p_longitude numeric DEFAULT NULL)
RETURNS TABLE (source text, arret_id text, jour text, heure text, ligne text, nom_ligne text, couleur text, destination text, train boolean,
               trajet text, route text, retard_min integer, etat text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.source, d.arret_id, to_char(d.jour, 'YYYY-MM-DD'), d.heure, d.ligne, d.nom_ligne, d.couleur, d.destination, d.train,
         d.trajet, d.route, rt.retard_min, rt.etat
    FROM app.transports_arrets(p_latitude, p_longitude) a
    JOIN transport_depart d ON d.source = a.source AND d.arret_id = a.id
    LEFT JOIN LATERAL (
      SELECT r.retard_min, r.etat FROM transport_rt r JOIN transport_flux f ON f.id = r.flux
       WHERE r.source = d.source AND r.trajet = d.trajet AND r.service_le = d.service_le AND r.quai = d.quai
         AND f.actif AND f.reussite_le > now() - interval '15 minutes'
       ORDER BY (r.etat IS NOT NULL) DESC, f.reussite_le DESC LIMIT 1
    ) rt ON true
   WHERE a.affiche AND d.jour BETWEEN p_du AND least(p_au, p_du + 13)
   ORDER BY d.jour, d.heure, d.ligne
$$;

CREATE FUNCTION app.transports_trafic(p_latitude numeric DEFAULT NULL, p_longitude numeric DEFAULT NULL)
RETURNS TABLE (source text, flux text, libelle text, reussite_le timestamptz, frais boolean,
               alerte_id text, entete text, description text, url text, effet text, debut timestamptz, fin timestamptz, arrets text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH aff AS (
    SELECT a.source, a.id FROM app.transports_arrets(p_latitude, p_longitude) a WHERE a.affiche
  ), dep AS (
    SELECT DISTINCT d.source, d.arret_id, d.route, d.trajet FROM transport_depart d JOIN aff ON aff.source = d.source AND aff.id = d.arret_id
     WHERE d.jour BETWEEN (now() AT TIME ZONE 'Europe/Paris')::date AND (now() AT TIME ZONE 'Europe/Paris')::date + 7
  ), fl AS (
    SELECT f.*, (f.reussite_le > now() - interval '15 minutes') AS frais FROM transport_flux f
     WHERE f.actif AND EXISTS (SELECT 1 FROM aff WHERE aff.source = f.source)
  )
  SELECT fl.source, fl.id, fl.libelle, fl.reussite_le, coalesce(fl.frais, false),
         al.id, al.entete, al.description, al.url, al.effet, al.debut, al.fin, al.arrets_touches
    FROM fl
    LEFT JOIN LATERAL (
      SELECT x.*, ARRAY(SELECT DISTINCT dep.arret_id FROM dep WHERE dep.source = x.source
                          AND (dep.arret_id = ANY (x.arrets) OR dep.route = ANY (x.routes) OR dep.trajet = ANY (x.trajets))
                        ORDER BY 1) AS arrets_touches
        FROM transport_alerte x
       WHERE x.flux = fl.id AND fl.frais
         AND (x.fin IS NULL OR x.fin > now()) AND (x.debut IS NULL OR x.debut < now() + interval '7 days')
    ) al ON cardinality(al.arrets_touches) > 0
   ORDER BY fl.source, fl.id, al.debut NULLS FIRST, al.id
$$;

REVOKE EXECUTE ON FUNCTION app.transports_arrets(numeric, numeric), app.transports_departs(date, date, numeric, numeric),
  app.transports_trafic(numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.transports_arrets(numeric, numeric), app.transports_departs(date, date, numeric, numeric),
  app.transports_trafic(numeric, numeric) TO tav_app;
