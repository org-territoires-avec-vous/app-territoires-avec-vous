-- =====================================================================
-- T29 — Carburants autour de la mairie ou autour de moi (décision 0058).
--
-- Le flux public « prix des carburants en France — flux instantané v2 » est
-- lu une fois par heure par une tâche planifiée (lib/carburants.js), pour les
-- seuls départements des communes servies, et écrit ici. Aucun appel au flux
-- pendant une requête d’habitant.
--
-- ⛔ Le flux ne porte AUCUNE enseigne (leçon de MAT, ADR-0047) : une station
-- s’appelle « Station — adresse, ville » tant que l’intercommunalité ne l’a
-- pas nommée, par son identifiant (carburant_nom).
-- ⛔ Chaque carburant a SA date : le prix et son relevé vont ensemble, jamais
-- un prix sans date.
-- ⛔ La position d’un habitant (« Autour de moi ») n’entre dans aucune table :
-- elle n’est qu’un argument de app.carburants_autour().
-- =====================================================================

-- Données publiques de la source, communes à toute la plateforme.
CREATE TABLE carburant_station (
  id          text PRIMARY KEY CHECK (id ~ '^[0-9]{6,10}$'),
  departement text NOT NULL CHECK (departement ~ '^[0-9][0-9AB][0-9]?$'),
  cp          text NOT NULL CHECK (cp ~ '^[0-9]{5}$'),
  adresse     text NOT NULL CHECK (length(adresse) <= 300),
  ville       text NOT NULL CHECK (length(ville) <= 120),
  latitude    numeric(9, 6) CHECK (latitude BETWEEN -90 AND 90),
  longitude   numeric(9, 6) CHECK (longitude BETWEEN -180 AND 180),
  vu_le       timestamptz NOT NULL DEFAULT now(),
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE INDEX ON carburant_station (departement);

CREATE TABLE carburant_prix (
  station_id text NOT NULL REFERENCES carburant_station ON DELETE CASCADE,
  carburant  text NOT NULL CHECK (carburant IN ('gazole', 'e10', 'sp95', 'sp98', 'e85', 'gplc')),
  prix       numeric(5, 3) NOT NULL CHECK (prix > 0 AND prix < 10),
  maj        timestamptz NOT NULL,
  PRIMARY KEY (station_id, carburant)
);

-- État de la lecture du flux : une seule ligne. Un flux en panne garde les
-- derniers prix, datés ; la supervision le signale.
CREATE TABLE carburant_flux (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  reussite_le timestamptz,
  echec_le    timestamptz,
  motif       text CHECK (length(motif) <= 300),
  stations    integer CHECK (stations >= 0)
);
INSERT INTO carburant_flux DEFAULT VALUES;

-- Le nom d’une station, saisi par l’intercommunalité pour tout son territoire,
-- par l’identifiant relevé sur prix-carburants.gouv.fr (jamais déduit).
CREATE TABLE carburant_nom (
  territoire_id uuid NOT NULL REFERENCES territoire,
  station_id    text NOT NULL CHECK (station_id ~ '^[0-9]{6,10}$'),
  nom           text NOT NULL CHECK (length(btrim(nom)) BETWEEN 1 AND 80),
  auteur_id     uuid REFERENCES utilisateur,
  maj_le        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (territoire_id, station_id)
);

ALTER TABLE carburant_station ENABLE ROW LEVEL SECURITY;
ALTER TABLE carburant_station FORCE ROW LEVEL SECURITY;
ALTER TABLE carburant_prix ENABLE ROW LEVEL SECURITY;
ALTER TABLE carburant_prix FORCE ROW LEVEL SECURITY;
ALTER TABLE carburant_flux ENABLE ROW LEVEL SECURITY;
ALTER TABLE carburant_flux FORCE ROW LEVEL SECURITY;
ALTER TABLE carburant_nom ENABLE ROW LEVEL SECURITY;
ALTER TABLE carburant_nom FORCE ROW LEVEL SECURITY;

-- Source publique : lisible par les consoles (adresse à côté du nom saisi) ;
-- écrite par la seule tâche, au travers de ses fonctions d’entrée.
CREATE POLICY admin_lire ON carburant_station FOR SELECT USING (app.role() IN ('admin_territoire', 'super_admin'));
CREATE POLICY admin_lire ON carburant_prix FOR SELECT USING (app.role() IN ('admin_territoire', 'super_admin'));
CREATE POLICY super_lire ON carburant_flux FOR SELECT USING (app.role() IN ('admin_territoire', 'super_admin'));
-- Les noms : l’intercommunalité de leur territoire, et le super-admin ; une mairie, non.
CREATE POLICY territoire_lire ON carburant_nom FOR SELECT USING (app.peut_lire(territoire_id, NULL) AND app.role() <> 'admin_commune');
CREATE POLICY territoire_ecrire ON carburant_nom FOR ALL
  USING (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL));
DO $$ BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON carburant_station FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON carburant_prix FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON carburant_flux FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON carburant_nom FOR SELECT TO %I USING (true)', current_user);
END $$;

-- Départements à lire : ceux des communes servies, s’il n’y a pas eu de
-- lecture réussie depuis 50 minutes (plusieurs instances : une seule lit).
CREATE FUNCTION app.carburants_a_lire()
RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT btrim(c.departement) FROM commune c
   WHERE c.statut IN ('active', 'en_arrivee') AND c.departement IS NOT NULL AND btrim(c.departement) <> ''
     AND NOT EXISTS (SELECT 1 FROM carburant_flux f WHERE f.reussite_le > now() - interval '50 minutes')
   ORDER BY 1
$$;

-- Écrit une lecture complète du flux pour ces départements (verrou de
-- transaction : deux instances n’écrivent pas en même temps). Les carburants
-- qu’une station ne déclare plus disparaissent ; une station absente du flux
-- depuis 30 jours aussi. Renvoie le nombre de stations écrites, -1 si occupé.
CREATE FUNCTION app.carburants_importer(p_departements text[], p_stations jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  n integer;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('tav:carburants')) THEN RETURN -1; END IF;
  CREATE TEMP TABLE lus ON COMMIT DROP AS
    SELECT s->>'id' AS id, s->>'departement' AS departement, s->>'cp' AS cp, s->>'adresse' AS adresse, s->>'ville' AS ville,
           (s->>'latitude')::numeric(9, 6) AS latitude, (s->>'longitude')::numeric(9, 6) AS longitude, s->'prix' AS prix
      FROM jsonb_array_elements(p_stations) s
     WHERE s->>'departement' = ANY (p_departements);
  INSERT INTO carburant_station (id, departement, cp, adresse, ville, latitude, longitude, vu_le)
  SELECT id, departement, cp, adresse, ville, latitude, longitude, now() FROM lus
  ON CONFLICT (id) DO UPDATE SET departement = excluded.departement, cp = excluded.cp, adresse = excluded.adresse,
    ville = excluded.ville, latitude = excluded.latitude, longitude = excluded.longitude, vu_le = now();
  DELETE FROM carburant_prix p USING lus l
   WHERE p.station_id = l.id AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(l.prix) x WHERE x->>'carburant' = p.carburant);
  INSERT INTO carburant_prix (station_id, carburant, prix, maj)
  SELECT l.id, x->>'carburant', (x->>'prix')::numeric(5, 3), (x->>'maj')::timestamptz FROM lus l, jsonb_array_elements(l.prix) x
  ON CONFLICT (station_id, carburant) DO UPDATE SET prix = excluded.prix, maj = excluded.maj;
  DELETE FROM carburant_station WHERE departement = ANY (p_departements) AND vu_le < now() - interval '30 days';
  SELECT count(*) INTO n FROM lus;
  UPDATE carburant_flux SET reussite_le = now(), stations = n, motif = NULL;
  RETURN n;
END $$;

-- Une lecture ratée : on la note, les prix restent. Renvoie la dernière réussite.
CREATE FUNCTION app.carburants_echec(p_motif text)
RETURNS timestamptz
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE carburant_flux SET echec_le = now(), motif = left(p_motif, 300) RETURNING reussite_le
$$;

-- Les stations autour d’un point, pour l’habitant de la commune de l’adresse.
-- Point absent ⇒ la mairie. Rayon : celui de l’agenda (un seul réglage,
-- décision 0058). Sans coordonnées, une station n’a pas de distance : on garde
-- celles des codes postaux de la commune (autour de la mairie), distance nulle.
CREATE FUNCTION app.carburants_autour(p_latitude numeric, p_longitude numeric)
RETURNS TABLE (id text, nom text, adresse text, cp text, ville text, distance_km numeric, prix jsonb)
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
  SELECT s.id, n.nom, s.adresse, s.cp, s.ville, s.d,
         coalesce((SELECT jsonb_agg(jsonb_build_object('carburant', p.carburant, 'prix', p.prix, 'maj', p.maj) ORDER BY p.carburant)
                     FROM carburant_prix p WHERE p.station_id = s.id), '[]'::jsonb)
    FROM s LEFT JOIN carburant_nom n ON n.station_id = s.id AND n.territoire_id = app.territoire()
   WHERE ((s.d IS NOT NULL AND s.d <= s.rayon) OR (s.latitude IS NULL AND s.mairie AND s.cp = ANY (s.codes_postaux)))
     AND EXISTS (SELECT 1 FROM carburant_prix p WHERE p.station_id = s.id)
   ORDER BY s.d NULLS LAST, s.id
   LIMIT 150
$$;

-- Date de la dernière lecture réussie du flux, pour l’habitant.
CREATE FUNCTION app.carburants_flux()
RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT reussite_le FROM carburant_flux
$$;

REVOKE EXECUTE ON FUNCTION app.carburants_flux(), app.carburants_a_lire(), app.carburants_importer(text[], jsonb), app.carburants_echec(text),
  app.carburants_autour(numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.carburants_flux(), app.carburants_a_lire(), app.carburants_importer(text[], jsonb), app.carburants_echec(text),
  app.carburants_autour(numeric, numeric) TO tav_app;
GRANT SELECT ON carburant_station, carburant_prix, carburant_flux TO tav_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON carburant_nom TO tav_app;

-- Tuile « Carburants » en option ; l’écran existe partout et figure au plan du site.
INSERT INTO module (code, libelle, phase, par_defaut, ancre, rubrique, sous_titre, icone, teinte)
VALUES ('carburants', 'Carburants', 1, false, 'carburants', 'annuaires', 'Prix autour de la mairie', '⛽', '#fee2e2')
ON CONFLICT (code) DO NOTHING;
