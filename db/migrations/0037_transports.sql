-- =====================================================================
-- T30 — Bus et trains (décision 0062).
--
-- Les horaires théoriques publiés en données ouvertes (GTFS) — cars Rémi de
-- la Région Centre-Val de Loire, trains de la SNCF — sont lus une fois par
-- jour par une tâche planifiée (lib/transports.js), réduits aux arrêts proches
-- des communes servies et aux 14 prochains jours, et écrits ici. Aucun appel
-- aux sources pendant une requête d’habitant ; aucun horaire saisi à la main.
--
-- Choix des arrêts d’une commune : AUTOMATIQUE par défaut (arrêts de car à
-- 2 km au plus de la mairie ; les deux gares les MIEUX DESSERVIES à 10 km au
-- plus — pas les plus proches : pour Mézières-lez-Cléry, ce seraient deux
-- haltes peu desservies, devant Meung-sur-Loire),
-- puis AFFINÉ par la mairie (afficher ou masquer un arrêt), choix du porteur
-- du 13 décembre 2026.
-- =====================================================================

-- Sources : données de la plateforme. departements NULL = source nationale.
CREATE TABLE transport_source (
  id           text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,30}$'),
  libelle      text NOT NULL CHECK (length(btrim(libelle)) BETWEEN 1 AND 120),
  url          text NOT NULL CHECK (url ~ '^https://'),
  site         text CHECK (site ~ '^https://'),
  lien_tad     text CHECK (lien_tad ~ '^https://'),
  departements text[] CHECK (departements IS NULL OR cardinality(departements) > 0),
  reussite_le  timestamptz,
  echec_le     timestamptz,
  motif        text CHECK (length(motif) <= 300),
  couvre_jusqu date,
  departs      integer CHECK (departs >= 0)
);

INSERT INTO transport_source (id, libelle, url, site, lien_tad, departements) VALUES
  ('remi', 'Rémi — cars de la Région Centre-Val de Loire',
   'https://fr.ftp.opendatasoft.com/centrevaldeloire/OKINAGTFS/GTFS_AO/REMI.zip',
   'https://www.remi-centrevaldeloire.fr/', 'https://www.remi-centrevaldeloire.fr/se-deplacer/transports-a-la-demande',
   '{18,28,36,37,41,45}'),
  ('sncf', 'SNCF — TER, Intercités et TGV',
   'https://eu.ftp.opendatasoft.com/sncf/plandata/Export_OpenData_SNCF_GTFS_NewTripId.zip',
   'https://www.sncf-connect.com/', NULL, NULL);

CREATE TABLE transport_arret (
  source    text NOT NULL REFERENCES transport_source ON DELETE CASCADE,
  id        text NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
  nom       text NOT NULL CHECK (length(nom) BETWEEN 1 AND 120),
  latitude  numeric(9, 6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9, 6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  train     boolean NOT NULL,
  PRIMARY KEY (source, id)
);

CREATE TABLE transport_depart (
  source      text NOT NULL,
  arret_id    text NOT NULL,
  jour        date NOT NULL,
  heure       text NOT NULL CHECK (heure ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  ligne       text CHECK (length(ligne) <= 20),
  nom_ligne   text CHECK (length(nom_ligne) <= 120),
  couleur     text CHECK (couleur ~ '^[0-9a-f]{6}$'),
  destination text CHECK (length(destination) <= 120),
  train       boolean NOT NULL,
  FOREIGN KEY (source, arret_id) REFERENCES transport_arret ON DELETE CASCADE
);
CREATE INDEX ON transport_depart (source, arret_id, jour, heure);

-- Le choix de la mairie : afficher (true) ou masquer (false) un arrêt ; sans
-- ligne, c’est le choix automatique. Pas de FK vers l’arrêt : un arrêt absent
-- d’une lecture garde le choix fait pour lui.
CREATE TABLE transport_choix (
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  source        text NOT NULL REFERENCES transport_source,
  arret_id      text NOT NULL CHECK (length(arret_id) BETWEEN 1 AND 200),
  affiche       boolean NOT NULL,
  auteur_id     uuid REFERENCES utilisateur,
  maj_le        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (commune_id, source, arret_id),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

ALTER TABLE transport_source ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_source FORCE ROW LEVEL SECURITY;
ALTER TABLE transport_arret ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_arret FORCE ROW LEVEL SECURITY;
ALTER TABLE transport_depart ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_depart FORCE ROW LEVEL SECURITY;
ALTER TABLE transport_choix ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_choix FORCE ROW LEVEL SECURITY;

-- Sources et arrêts : publics, lus par les consoles ; écrits par la tâche seule.
CREATE POLICY admin_lire ON transport_source FOR SELECT USING (app.role() IN ('admin_commune', 'admin_territoire', 'super_admin'));
CREATE POLICY admin_lire ON transport_arret FOR SELECT USING (app.role() IN ('admin_commune', 'admin_territoire', 'super_admin'));
CREATE POLICY super_lire ON transport_depart FOR SELECT USING (app.role() = 'super_admin');
CREATE POLICY admin_lire ON transport_choix FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY admin_ecrire ON transport_choix FOR ALL USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id));
DO $$ BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON transport_source FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON transport_arret FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON transport_depart FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON transport_choix FOR SELECT TO %I USING (true)', current_user);
END $$;

-- Communes servies et situées.
CREATE FUNCTION app.transports_points()
RETURNS TABLE (latitude numeric, longitude numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.latitude, c.longitude FROM commune c
   WHERE c.statut IN ('active', 'en_arrivee') AND c.latitude IS NOT NULL AND c.longitude IS NOT NULL
$$;

-- Sources à relire : utiles à une commune servie (son département, ou source
-- nationale), sans lecture réussie depuis 20 h, ni échec depuis 1 h.
CREATE FUNCTION app.transports_a_lire()
RETURNS TABLE (id text, url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.url FROM transport_source s
   WHERE (s.reussite_le IS NULL OR s.reussite_le < now() - interval '20 hours')
     AND (s.echec_le IS NULL OR s.echec_le < now() - interval '1 hour')
     AND EXISTS (SELECT 1 FROM commune c
                  WHERE c.statut IN ('active', 'en_arrivee') AND c.latitude IS NOT NULL
                    AND (s.departements IS NULL OR btrim(c.departement) = ANY (s.departements)))
   ORDER BY s.id
$$;

-- Remplace tout ce qu’une source a écrit par une lecture complète (verrou :
-- deux instances n’écrivent pas en même temps). Renvoie le nombre de départs
-- écrits, -1 si occupé.
CREATE FUNCTION app.transports_importer(p_source text, p_arrets jsonb, p_departs jsonb, p_couvre date)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  n integer;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('tav:transports:' || p_source)) THEN RETURN -1; END IF;
  DELETE FROM transport_depart WHERE source = p_source;
  DELETE FROM transport_arret a WHERE a.source = p_source
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_arrets) x WHERE x->>'id' = a.id);
  INSERT INTO transport_arret (source, id, nom, latitude, longitude, train)
  SELECT p_source, x->>'id', x->>'nom', (x->>'latitude')::numeric(9, 6), (x->>'longitude')::numeric(9, 6), (x->>'train')::boolean
    FROM jsonb_array_elements(p_arrets) x
  ON CONFLICT (source, id) DO UPDATE SET nom = excluded.nom, latitude = excluded.latitude, longitude = excluded.longitude, train = excluded.train;
  INSERT INTO transport_depart (source, arret_id, jour, heure, ligne, nom_ligne, couleur, destination, train)
  SELECT p_source, x->>'arret', (x->>'jour')::date, x->>'heure', x->>'ligne', x->>'nom_ligne', x->>'couleur', x->>'destination', (x->>'train')::boolean
    FROM jsonb_array_elements(p_departs) x;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE transport_source SET reussite_le = now(), motif = NULL, couvre_jusqu = p_couvre, departs = n WHERE id = p_source;
  RETURN n;
END $$;

-- Une lecture ratée : notée, les horaires restent. Renvoie la dernière réussite.
CREATE FUNCTION app.transports_echec(p_source text, p_motif text)
RETURNS timestamptz
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE transport_source SET echec_le = now(), motif = left(p_motif, 300) WHERE id = p_source RETURNING reussite_le
$$;

-- Les arrêts proposés à la commune du contexte (habitant ou mairie) : à 10 km
-- au plus de la mairie, avec le choix automatique, celui de la mairie, et ce
-- qui est affiché (le choix de la mairie, sinon l’automatique). Gares : les
-- deux qui ont le plus de départs dans les horaires lus, la plus proche à égalité.
CREATE FUNCTION app.transports_arrets()
RETURNS TABLE (source text, id text, nom text, train boolean, distance_km numeric, auto boolean, choix boolean, affiche boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH ici AS (
    SELECT c.id, c.latitude, c.longitude FROM commune c
     WHERE c.id = app.commune() AND c.territoire_id = app.territoire() AND app.role() IN ('public', 'admin_commune')
       AND c.latitude IS NOT NULL
  ), a AS (
    SELECT t.source, t.id, t.nom, t.train, app.distance_km(ici.latitude, ici.longitude, t.latitude, t.longitude) AS d, ici.id AS commune_id
      FROM transport_arret t, ici
  ), proches AS (
    SELECT a.*, row_number() OVER (PARTITION BY a.train ORDER BY
             CASE WHEN a.train THEN -(SELECT count(*) FROM transport_depart x WHERE x.source = a.source AND x.arret_id = a.id) ELSE 0 END,
             a.d, a.nom) AS rang
      FROM a WHERE a.d <= 10
  )
  SELECT p.source, p.id, p.nom, p.train, round(p.d, 1),
         (CASE WHEN p.train THEN p.rang <= 2 ELSE p.d <= 2 END) AS auto,
         ch.affiche,
         coalesce(ch.affiche, CASE WHEN p.train THEN p.rang <= 2 ELSE p.d <= 2 END)
    FROM proches p
    LEFT JOIN transport_choix ch ON ch.commune_id = p.commune_id AND ch.source = p.source AND ch.arret_id = p.id
   ORDER BY p.train, p.d, p.nom
$$;

-- Les départs des arrêts affichés pour la commune du contexte, du jour p_du
-- (inclus) au jour p_au (inclus).
CREATE FUNCTION app.transports_departs(p_du date, p_au date)
RETURNS TABLE (source text, arret_id text, jour text, heure text, ligne text, nom_ligne text, couleur text, destination text, train boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.source, d.arret_id, to_char(d.jour, 'YYYY-MM-DD'), d.heure, d.ligne, d.nom_ligne, d.couleur, d.destination, d.train
    FROM app.transports_arrets() a
    JOIN transport_depart d ON d.source = a.source AND d.arret_id = a.id
   WHERE a.affiche AND d.jour BETWEEN p_du AND least(p_au, p_du + 13)
   ORDER BY d.jour, d.heure, d.ligne
$$;

-- Ce que l’habitant doit savoir des sources : dates de lecture et liens.
CREATE FUNCTION app.transports_sources()
RETURNS TABLE (id text, libelle text, site text, lien_tad text, reussite_le timestamptz, echec_le timestamptz, couvre_jusqu text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.libelle, s.site, s.lien_tad, s.reussite_le, s.echec_le, to_char(s.couvre_jusqu, 'YYYY-MM-DD')
    FROM transport_source s ORDER BY s.id
$$;

REVOKE EXECUTE ON FUNCTION app.transports_points(), app.transports_a_lire(), app.transports_importer(text, jsonb, jsonb, date),
  app.transports_echec(text, text), app.transports_arrets(), app.transports_departs(date, date), app.transports_sources() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.transports_points(), app.transports_a_lire(), app.transports_importer(text, jsonb, jsonb, date),
  app.transports_echec(text, text), app.transports_arrets(), app.transports_departs(date, date), app.transports_sources() TO tav_app;
GRANT SELECT ON transport_source, transport_arret, transport_depart TO tav_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON transport_choix TO tav_app;

-- Tuile « Bus et trains » par défaut ; la mairie peut la masquer. MAT n’a pas
-- de tuile : on y entre par le bandeau de l’accueil, à côté de celui du
-- carburant (repris tel quel ici). La tuile sert le plan du site et le bureau ;
-- rubrique « Actualité et calendrier » (des horaires), où elle complète la
-- 2ᵉ rangée : en « Associations et entreprises », elle ajoutait une rangée et
-- déséquilibrait les trois colonnes du bureau (décision 0029).
INSERT INTO module (code, libelle, phase, par_defaut, ordre_defaut, ancre, rubrique, sous_titre, icone, teinte)
VALUES ('transports', 'Bus et trains', 1, true, 16, 'transports', 'actualite', 'Prochains départs', '🚌', '#dbeafe')
ON CONFLICT (code) DO NOTHING;

INSERT INTO tuile (territoire_id, commune_id, module, zone, ordre, visible)
SELECT t.territoire_id, t.commune_id, 'transports', 'accueil', max(t.ordre) + 1, true
  FROM tuile t
 WHERE t.zone = 'accueil'
 GROUP BY t.territoire_id, t.commune_id
HAVING count(*) < 18 AND NOT bool_or(t.module IS NOT DISTINCT FROM 'transports');
