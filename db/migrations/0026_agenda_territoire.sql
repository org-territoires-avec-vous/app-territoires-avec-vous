-- =====================================================================
-- Agenda du territoire (décision 0054) : toutes les manifestations publiées
-- des communes servies du territoire de l’adresse, et celles de
-- l’intercommunalité qui ciblent cette commune, avec la distance entre
-- mairies (BF-31 : rayon réglable par la commune, 20 km par défaut).
--
-- La RLS du contexte « public » reste inchangée (elle ne montre que la
-- commune de l’adresse) : la lecture inter-communes passe par une fonction
-- d’entrée qui ne rend que des champs publics, comme app.publications_suivies.
-- =====================================================================

-- Le rayon existait depuis 0002 sans borne ni usage : une valeur aberrante
-- (0, négative, 30 000) ne doit pas pouvoir s’enregistrer.
ALTER TABLE commune_preference ADD CONSTRAINT commune_preference_rayon_check
  CHECK (rayon_evenements_km BETWEEN 1 AND 100);

-- Distance à vol d’oiseau (km) entre deux points, sans extension (règle de
-- portabilité) ; nulle si une coordonnée manque — jamais « 0 km » inventé.
CREATE FUNCTION app.distance_km(lat1 numeric, lon1 numeric, lat2 numeric, lon2 numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN lat1 IS NULL OR lon1 IS NULL OR lat2 IS NULL OR lon2 IS NULL THEN NULL
    ELSE round((6371 * 2 * asin(least(1, sqrt(
      power(sin(radians((lat2 - lat1)::float8) / 2), 2)
      + cos(radians(lat1::float8)) * cos(radians(lat2::float8)) * power(sin(radians((lon2 - lon1)::float8) / 2), 2)))))::numeric, 1)
  END
$$;

-- Les manifestations à venir (ou finies depuis moins d’un jour, comme
-- /api/agenda) : publiées, de type événement ;
--   • canal commune : communes du territoire de l’adresse, servies
--     (active, en arrivée), la commune de l’adresse comprise ;
--   • canal territoire : seulement celles qui ciblent la commune de l’adresse
--     (même règle que la RLS, app.publication_pour_commune).
-- Photos publiques seulement (clé d’objet et texte alternatif).
CREATE FUNCTION app.agenda_territoire()
RETURNS TABLE (id uuid, canal canal, commune_id uuid, commune text, titre text, corps text, debut timestamptz, fin timestamptz,
               lieu text, importe boolean, distance_km numeric, photos jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.canal, p.commune_id, c.nom, p.titre, p.corps, p.debut, p.fin, p.lieu, p.source_ical IS NOT NULL,
         CASE WHEN p.commune_id = app.commune() THEN 0
              ELSE app.distance_km(ici.latitude, ici.longitude, c.latitude, c.longitude) END,
         coalesce((SELECT jsonb_agg(jsonb_build_object('cle', m.cle_objet, 'alt', coalesce(m.texte_alt, '')) ORDER BY x.n)
                     FROM unnest(p.photos) WITH ORDINALITY x(media, n)
                     JOIN media m ON m.id = x.media AND m.commune_id = p.commune_id AND NOT m.prive), '[]'::jsonb)
    FROM publication p
    JOIN commune ici ON ici.id = app.commune() AND ici.territoire_id = app.territoire()
    LEFT JOIN commune c ON c.id = p.commune_id AND c.territoire_id = p.territoire_id
   WHERE app.role() = 'public' AND app.commune() IS NOT NULL
     AND p.territoire_id = app.territoire()
     AND p.type = 'evenement' AND p.statut = 'publiee'
     AND coalesce(p.fin, p.debut) >= now() - interval '1 day'
     AND ( (p.canal = 'commune' AND c.statut IN ('active', 'en_arrivee'))
        OR (p.canal = 'territoire' AND app.publication_pour_commune(p.id, app.commune())) )
   ORDER BY p.debut NULLS LAST, p.id
   LIMIT 300
$$;

REVOKE EXECUTE ON FUNCTION app.distance_km(numeric, numeric, numeric, numeric), app.agenda_territoire() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.distance_km(numeric, numeric, numeric, numeric), app.agenda_territoire() TO tav_app;
