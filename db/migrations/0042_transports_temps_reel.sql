-- =====================================================================
-- Info trafic des bus et trains (décision 0063, complète 0062).
--
-- Des flux GTFS-RT (retards, suppressions, alertes) sont lus toutes les deux
-- minutes par une tâche (lib/transports-rt.js), rapprochés des départs lus
-- dans les horaires (même trajet, même jour de service, même quai), et
-- écrits ici. Rien n’est affiché d’un flux qui n’a pas été lu depuis
-- 15 minutes : l’habitant voit alors « info trafic indisponible » et les
-- horaires théoriques, jamais un retard d’il y a une heure.
--
-- Les flux sont des LIGNES de transport_flux, pas du code : un réseau qui
-- publie un flux s’ajoute par une ligne (scripts/tester-flux-rt.js d’abord).
-- =====================================================================

-- Les départs gardent ce qui permet de les rapprocher d’un flux.
ALTER TABLE transport_depart
  ADD COLUMN trajet     text CHECK (length(trajet) <= 200),
  ADD COLUMN service_le date,
  ADD COLUMN quai       text CHECK (length(quai) <= 200),
  ADD COLUMN route      text CHECK (length(route) <= 200),
  ADD COLUMN sequence   integer CHECK (sequence >= 0);
CREATE INDEX ON transport_depart (source, trajet, service_le);

CREATE TABLE transport_flux (
  id          text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,40}$'),
  source      text NOT NULL REFERENCES transport_source ON DELETE CASCADE,
  libelle     text NOT NULL CHECK (length(btrim(libelle)) BETWEEN 1 AND 120),
  url         text NOT NULL CHECK (url ~ '^https://'),
  actif       boolean NOT NULL DEFAULT true,
  reussite_le timestamptz,
  echec_le    timestamptz,
  motif       text CHECK (length(motif) <= 300),
  horodatage  timestamptz,           -- l’heure du flux lui-même (en-tête)
  rapproches  integer CHECK (rapproches >= 0) -- trajets du flux reconnus dans nos horaires
);

-- SNCF : flux publiés sur le point d’accès national (transport.data.gouv.fr).
-- ⚠️ Adresses à confirmer en recette (injoignables depuis le développement) :
-- la supervision alerte si elles ne répondent pas.
INSERT INTO transport_flux (id, source, libelle, url) VALUES
  ('sncf-retards', 'sncf', 'SNCF — retards et suppressions', 'https://proxy.transport.data.gouv.fr/resource/sncf-all-gtfs-rt-trip-updates'),
  ('sncf-alertes', 'sncf', 'SNCF — alertes', 'https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-service-alerts');

-- Retard ou suppression d’un départ, rapproché à la lecture du flux.
CREATE TABLE transport_rt (
  flux       text NOT NULL REFERENCES transport_flux ON DELETE CASCADE,
  source     text NOT NULL,
  trajet     text NOT NULL CHECK (length(trajet) <= 200),
  service_le date NOT NULL,
  quai       text NOT NULL CHECK (length(quai) <= 200),
  retard_min integer CHECK (retard_min BETWEEN -1440 AND 1440),
  etat       text CHECK (etat IN ('supprime', 'saute')),
  PRIMARY KEY (flux, trajet, service_le, quai)
);

-- Alertes qui touchent une ligne, un arrêt ou un trajet de nos horaires.
CREATE TABLE transport_alerte (
  flux        text NOT NULL REFERENCES transport_flux ON DELETE CASCADE,
  source      text NOT NULL,
  id          text NOT NULL CHECK (length(id) BETWEEN 1 AND 200),
  entete      text CHECK (length(entete) <= 300),
  description text CHECK (length(description) <= 2000),
  url         text CHECK (url ~ '^https://' AND length(url) <= 500),
  effet       text CHECK (length(effet) <= 60),
  debut       timestamptz,
  fin         timestamptz,
  routes      text[] NOT NULL DEFAULT '{}',
  arrets      text[] NOT NULL DEFAULT '{}',
  trajets     text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (flux, id)
);

ALTER TABLE transport_flux ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_flux FORCE ROW LEVEL SECURITY;
ALTER TABLE transport_rt ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_rt FORCE ROW LEVEL SECURITY;
ALTER TABLE transport_alerte ENABLE ROW LEVEL SECURITY;
ALTER TABLE transport_alerte FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_lire ON transport_flux FOR SELECT USING (app.role() IN ('admin_commune', 'admin_territoire', 'super_admin'));
CREATE POLICY super_lire ON transport_rt FOR SELECT USING (app.role() = 'super_admin');
CREATE POLICY super_lire ON transport_alerte FOR SELECT USING (app.role() = 'super_admin');
DO $$ BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON transport_flux FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON transport_rt FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON transport_alerte FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- Les horaires lus avant cette migration n’ont ni trajet ni quai : la source
-- est relue au prochain passage de la tâche (sans attendre 20 h).
CREATE OR REPLACE FUNCTION app.transports_a_lire()
RETURNS TABLE (id text, url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.url FROM transport_source s
   WHERE (s.reussite_le IS NULL OR s.reussite_le < now() - interval '20 hours'
          OR EXISTS (SELECT 1 FROM transport_depart d WHERE d.source = s.id AND d.trajet IS NULL))
     AND (s.echec_le IS NULL OR s.echec_le < now() - interval '1 hour')
     AND EXISTS (SELECT 1 FROM commune c
                  WHERE c.statut IN ('active', 'en_arrivee') AND c.latitude IS NOT NULL
                    AND (s.departements IS NULL OR btrim(c.departement) = ANY (s.departements)))
   ORDER BY s.id
$$;

CREATE OR REPLACE FUNCTION app.transports_importer(p_source text, p_arrets jsonb, p_departs jsonb, p_couvre date)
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
  INSERT INTO transport_depart (source, arret_id, jour, heure, ligne, nom_ligne, couleur, destination, train, trajet, service_le, quai, route, sequence)
  SELECT p_source, x->>'arret', (x->>'jour')::date, x->>'heure', x->>'ligne', x->>'nom_ligne', x->>'couleur', x->>'destination', (x->>'train')::boolean,
         x->>'trajet', (x->>'service_le')::date, x->>'quai', x->>'route', (x->>'sequence')::integer
    FROM jsonb_array_elements(p_departs) x;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE transport_source SET reussite_le = now(), motif = NULL, couvre_jusqu = p_couvre, departs = n WHERE id = p_source;
  RETURN n;
END $$;

-- Flux à relire : actifs, utiles (leur source a des départs), sans lecture
-- réussie depuis 110 s ni échec depuis 5 min.
CREATE FUNCTION app.transports_flux_a_lire()
RETURNS TABLE (id text, source text, url text, reussite_le timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT f.id, f.source, f.url, f.reussite_le FROM transport_flux f
   WHERE f.actif
     AND (f.reussite_le IS NULL OR f.reussite_le < now() - interval '110 seconds')
     AND (f.echec_le IS NULL OR f.echec_le < now() - interval '5 minutes')
     AND EXISTS (SELECT 1 FROM transport_depart d WHERE d.source = f.source)
   ORDER BY f.id
$$;

-- Les passages d’une source à rapprocher : aujourd’hui et demain (Paris).
CREATE FUNCTION app.transports_flux_passages(p_source text)
RETURNS TABLE (trajet text, service_le text, quai text, sequence integer, arret_id text, route text, jour text, heure text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.trajet, to_char(d.service_le, 'YYYY-MM-DD'), d.quai, d.sequence, d.arret_id, d.route, to_char(d.jour, 'YYYY-MM-DD'), d.heure
    FROM transport_depart d
   WHERE d.source = p_source AND d.trajet IS NOT NULL AND d.quai IS NOT NULL
     AND d.jour BETWEEN (now() AT TIME ZONE 'Europe/Paris')::date AND (now() AT TIME ZONE 'Europe/Paris')::date + 1
$$;

-- Remplace ce qu’un flux a écrit par une lecture complète. -1 si occupé.
CREATE FUNCTION app.transports_flux_importer(p_flux text, p_horodatage timestamptz, p_passages jsonb, p_alertes jsonb, p_rapproches integer)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_source text;
  n integer;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('tav:transports-rt:' || p_flux)) THEN RETURN -1; END IF;
  SELECT f.source INTO v_source FROM transport_flux f WHERE f.id = p_flux;
  IF v_source IS NULL THEN RAISE EXCEPTION 'flux inconnu'; END IF;
  DELETE FROM transport_rt WHERE flux = p_flux;
  DELETE FROM transport_alerte WHERE flux = p_flux;
  INSERT INTO transport_rt (flux, source, trajet, service_le, quai, retard_min, etat)
  SELECT p_flux, v_source, x->>'trajet', (x->>'service_le')::date, x->>'quai', (x->>'retard_min')::integer, x->>'etat'
    FROM jsonb_array_elements(p_passages) x
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO transport_alerte (flux, source, id, entete, description, url, effet, debut, fin, routes, arrets, trajets)
  SELECT p_flux, v_source, x->>'id', x->>'entete', x->>'description', x->>'url', x->>'effet',
         (x->>'debut')::timestamptz, (x->>'fin')::timestamptz,
         ARRAY(SELECT jsonb_array_elements_text(x->'routes')), ARRAY(SELECT jsonb_array_elements_text(x->'arrets')),
         ARRAY(SELECT jsonb_array_elements_text(x->'trajets'))
    FROM jsonb_array_elements(p_alertes) x
  ON CONFLICT DO NOTHING;
  UPDATE transport_flux SET reussite_le = now(), motif = NULL, horodatage = p_horodatage, rapproches = p_rapproches WHERE id = p_flux;
  RETURN n;
END $$;

-- Une lecture ratée : notée ; ce qui avait été lu cesse d’être affiché au
-- bout de 15 minutes (fraîcheur). Renvoie la dernière réussite.
CREATE FUNCTION app.transports_flux_echec(p_flux text, p_motif text)
RETURNS timestamptz
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE transport_flux SET echec_le = now(), motif = left(p_motif, 300) WHERE id = p_flux RETURNING reussite_le
$$;

-- Les départs des arrêts affichés, avec leur retard ou leur suppression si un
-- flux frais (lu depuis 15 minutes au plus) en dit quelque chose.
DROP FUNCTION app.transports_departs(date, date);
CREATE FUNCTION app.transports_departs(p_du date, p_au date)
RETURNS TABLE (source text, arret_id text, jour text, heure text, ligne text, nom_ligne text, couleur text, destination text, train boolean,
               trajet text, route text, retard_min integer, etat text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.source, d.arret_id, to_char(d.jour, 'YYYY-MM-DD'), d.heure, d.ligne, d.nom_ligne, d.couleur, d.destination, d.train,
         d.trajet, d.route, rt.retard_min, rt.etat
    FROM app.transports_arrets() a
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

-- L’info trafic de la commune du contexte : l’état des flux (lu quand, frais
-- ou non) et les alertes en cours ou à venir (7 jours) qui touchent un arrêt
-- affiché, une ligne ou un trajet qui y passe.
CREATE FUNCTION app.transports_trafic()
RETURNS TABLE (source text, flux text, libelle text, reussite_le timestamptz, frais boolean,
               alerte_id text, entete text, description text, url text, effet text, debut timestamptz, fin timestamptz, arrets text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH aff AS (
    SELECT a.source, a.id FROM app.transports_arrets() a WHERE a.affiche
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

REVOKE EXECUTE ON FUNCTION app.transports_flux_a_lire(), app.transports_flux_passages(text),
  app.transports_flux_importer(text, timestamptz, jsonb, jsonb, integer), app.transports_flux_echec(text, text),
  app.transports_departs(date, date), app.transports_trafic() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.transports_flux_a_lire(), app.transports_flux_passages(text),
  app.transports_flux_importer(text, timestamptz, jsonb, jsonb, integer), app.transports_flux_echec(text, text),
  app.transports_departs(date, date), app.transports_trafic() TO tav_app;
GRANT SELECT ON transport_flux, transport_rt, transport_alerte TO tav_app;
