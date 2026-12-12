-- =====================================================================
-- T27 — Marchés du territoire (décision 0057).
--
-- Chaque mairie saisit ses marchés : jours de la semaine, heures, lieu,
-- période (toute l’année, ou du … au …), et annule une date précise avec un
-- motif. L’habitant voit ceux de toutes les communes servies du territoire
-- par une fonction d’entrée (la RLS du public ne voit pas ces tables) ; les
-- dates de passage se calculent dans `lib/marches.js`, en dates de calendrier
-- à l’heure de Paris (ADR-0031 de MAT).
-- =====================================================================

CREATE TABLE marche (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  nom           text NOT NULL CHECK (length(btrim(nom)) BETWEEN 1 AND 120),
  lieu          text NOT NULL CHECK (length(btrim(lieu)) BETWEEN 1 AND 200),
  -- Facultatives : sans elles, la distance est celle de la mairie de la commune.
  latitude      numeric(9, 6) CHECK (latitude BETWEEN -90 AND 90),
  longitude     numeric(9, 6) CHECK (longitude BETWEEN -180 AND 180),
  -- Jours ISO : 1 = lundi … 7 = dimanche.
  jours         smallint[] NOT NULL CHECK (cardinality(jours) BETWEEN 1 AND 7 AND jours <@ '{1,2,3,4,5,6,7}'::smallint[]),
  heure_debut   time NOT NULL,
  heure_fin     time NOT NULL,
  du            date,
  au            date,
  actif         boolean NOT NULL DEFAULT true,
  auteur_id     uuid REFERENCES utilisateur,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  maj_le        timestamptz NOT NULL DEFAULT now(),
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CHECK (heure_fin > heure_debut),
  CHECK ((du IS NULL) = (au IS NULL) AND (au IS NULL OR au >= du)),
  UNIQUE (id, commune_id),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
CREATE INDEX ON marche (territoire_id, commune_id);

-- Annulation ponctuelle : la date reste affichée, « annulé », avec son motif.
CREATE TABLE marche_annulation (
  marche_id     uuid NOT NULL,
  territoire_id uuid NOT NULL,
  commune_id    uuid NOT NULL,
  date          date NOT NULL,
  motif         text NOT NULL CHECK (length(btrim(motif)) BETWEEN 1 AND 200),
  PRIMARY KEY (marche_id, date),
  FOREIGN KEY (marche_id, commune_id) REFERENCES marche (id, commune_id) ON DELETE CASCADE,
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

ALTER TABLE marche ENABLE ROW LEVEL SECURITY;
ALTER TABLE marche FORCE ROW LEVEL SECURITY;
ALTER TABLE marche_annulation ENABLE ROW LEVEL SECURITY;
ALTER TABLE marche_annulation FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_lire ON marche FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY admin_ecrire ON marche FOR ALL USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY admin_lire ON marche_annulation FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY admin_ecrire ON marche_annulation FOR ALL USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id));
DO $$ BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON marche FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON marche_annulation FOR SELECT TO %I USING (true)', current_user);
END $$;

-- Les marchés actifs des communes servies du territoire de l’adresse, dont la
-- période n’est pas finie (date de Paris), avec la commune, la distance depuis
-- la mairie de l’adresse (0 pour la commune elle-même ; lieu du marché s’il a
-- des coordonnées, sinon mairie de sa commune ; nulle sans coordonnées) et les
-- annulations à venir.
CREATE FUNCTION app.marches_territoire()
RETURNS TABLE (id uuid, commune_id uuid, commune text, nom text, lieu text, jours smallint[], heure_debut text, heure_fin text,
               du text, au text, distance_km numeric, annulations jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, m.commune_id, c.nom, m.nom, m.lieu, m.jours, to_char(m.heure_debut, 'HH24:MI'), to_char(m.heure_fin, 'HH24:MI'),
         to_char(m.du, 'YYYY-MM-DD'), to_char(m.au, 'YYYY-MM-DD'),
         CASE WHEN m.commune_id = ici.id THEN 0
              ELSE app.distance_km(ici.latitude, ici.longitude, coalesce(m.latitude, c.latitude), coalesce(m.longitude, c.longitude)) END,
         coalesce((SELECT jsonb_agg(jsonb_build_object('date', to_char(a.date, 'YYYY-MM-DD'), 'motif', a.motif) ORDER BY a.date)
                     FROM marche_annulation a
                    WHERE a.marche_id = m.id AND a.date >= (now() AT TIME ZONE 'Europe/Paris')::date), '[]'::jsonb)
    FROM marche m
    JOIN commune ici ON ici.id = app.commune() AND ici.territoire_id = app.territoire()
    JOIN commune c ON c.id = m.commune_id AND c.territoire_id = m.territoire_id
   WHERE app.role() = 'public' AND m.territoire_id = app.territoire()
     AND m.actif AND c.statut IN ('active', 'en_arrivee')
     AND (m.au IS NULL OR m.au >= (now() AT TIME ZONE 'Europe/Paris')::date)
   ORDER BY c.nom, m.nom, m.id
   LIMIT 300
$$;

REVOKE EXECUTE ON FUNCTION app.marches_territoire() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.marches_territoire() TO tav_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON marche, marche_annulation TO tav_app;

-- Écran « Marchés » : un module que la mairie peut ajouter à son accueil ;
-- l’écran existe dans toutes les communes et figure au plan du site.
INSERT INTO module (code, libelle, phase, par_defaut, ancre, rubrique, sous_titre, icone, teinte)
VALUES ('marches', 'Marchés', 1, false, 'marches', 'actualite', 'Aujourd’hui, demain…', '🧺', '#fef3c7')
ON CONFLICT (code) DO NOTHING;
