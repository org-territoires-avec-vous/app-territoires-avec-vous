-- =====================================================================
-- Marchés proposés par l’office de tourisme (décision 0067).
--
-- Un marché ajouté depuis une proposition (data/marches-modeles.json) garde
-- l’identifiant de la proposition (pas deux fois dans la même commune) et sa
-- source : libellé, adresse, date du relevé, affichés à l’habitant. Quand la
-- mairie le modifie, la source s’efface : c’est désormais la mairie qui le dit.
-- =====================================================================

ALTER TABLE marche
  ADD COLUMN modele         text CHECK (modele ~ '^[a-z0-9-]{1,60}$'),
  ADD COLUMN source_libelle text CHECK (length(btrim(source_libelle)) BETWEEN 1 AND 200),
  ADD COLUMN source_url     text CHECK (source_url ~ '^https://' AND length(source_url) <= 500),
  ADD COLUMN source_releve  date,
  ADD CHECK ((source_libelle IS NULL) = (source_url IS NULL) AND (source_url IS NULL) = (source_releve IS NULL));

CREATE UNIQUE INDEX marche_modele_unique ON marche (commune_id, modele) WHERE modele IS NOT NULL;

DROP FUNCTION app.marches_territoire();
CREATE FUNCTION app.marches_territoire()
RETURNS TABLE (id uuid, commune_id uuid, commune text, nom text, lieu text, jours smallint[], heure_debut text, heure_fin text,
               du text, au text, distance_km numeric, annulations jsonb, source jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, m.commune_id, c.nom, m.nom, m.lieu, m.jours, to_char(m.heure_debut, 'HH24:MI'), to_char(m.heure_fin, 'HH24:MI'),
         to_char(m.du, 'YYYY-MM-DD'), to_char(m.au, 'YYYY-MM-DD'),
         CASE WHEN m.commune_id = ici.id THEN 0
              ELSE app.distance_km(ici.latitude, ici.longitude, coalesce(m.latitude, c.latitude), coalesce(m.longitude, c.longitude)) END,
         coalesce((SELECT jsonb_agg(jsonb_build_object('date', to_char(a.date, 'YYYY-MM-DD'), 'motif', a.motif) ORDER BY a.date)
                     FROM marche_annulation a
                    WHERE a.marche_id = m.id AND a.date >= (now() AT TIME ZONE 'Europe/Paris')::date), '[]'::jsonb),
         CASE WHEN m.source_url IS NULL THEN NULL
              ELSE jsonb_build_object('libelle', m.source_libelle, 'url', m.source_url, 'releve', to_char(m.source_releve, 'YYYY-MM-DD')) END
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
