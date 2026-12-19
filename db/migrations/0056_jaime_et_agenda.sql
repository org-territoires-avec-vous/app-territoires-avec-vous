-- Retours du porteur (19 décembre 2026).
--
-- 1. « J’aime » sur une publication, comme MAT : un compteur, sans identifiant
--    (l’appareil retient qu’il a aimé, comme le soutien d’une idée). Seulement
--    sur une publication publiée du territoire, saisie (pas un événement importé).
ALTER TABLE publication ADD COLUMN jaime integer NOT NULL DEFAULT 0 CHECK (jaime >= 0);

CREATE FUNCTION app.aimer_publication(p_publication uuid, p_aime boolean)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE publication SET jaime = greatest(0, jaime + CASE WHEN p_aime THEN 1 ELSE -1 END)
   WHERE id = p_publication AND territoire_id = app.territoire()
     AND app.role() = 'public' AND app.commune() IS NOT NULL
     AND statut = 'publiee' AND source_ical IS NULL
  RETURNING jaime
$$;

-- 2. Une actualité « ajoutée aussi à l’agenda » (comme MAT, case décochée par
--    défaut) : elle reste dans les actualités et entre dans l’agenda à sa date.
ALTER TABLE publication ADD COLUMN agenda boolean NOT NULL DEFAULT false;
ALTER TABLE publication ADD CONSTRAINT publication_agenda_date CHECK (NOT agenda OR debut IS NOT NULL);

CREATE OR REPLACE FUNCTION app.agenda_territoire(p_latitude numeric DEFAULT NULL, p_longitude numeric DEFAULT NULL)
RETURNS TABLE (id uuid, canal canal, commune_id uuid, commune text, titre text, corps text, debut timestamptz, fin timestamptz,
               lieu text, importe boolean, distance_km numeric, photos jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.canal, p.commune_id, c.nom, p.titre, p.corps, p.debut, p.fin, p.lieu, p.source_ical IS NOT NULL,
         CASE WHEN p_latitude IS NOT NULL AND p_longitude IS NOT NULL
                THEN app.distance_km(p_latitude, p_longitude, c.latitude, c.longitude)
              WHEN p.commune_id = app.commune() THEN 0
              ELSE app.distance_km(ici.latitude, ici.longitude, c.latitude, c.longitude) END,
         coalesce((SELECT jsonb_agg(jsonb_build_object('cle', m.cle_objet, 'alt', coalesce(m.texte_alt, '')) ORDER BY x.n)
                     FROM unnest(p.photos) WITH ORDINALITY x(media, n)
                     JOIN media m ON m.id = x.media AND m.territoire_id = p.territoire_id
                                 AND m.commune_id IS NOT DISTINCT FROM p.commune_id AND NOT m.prive), '[]'::jsonb)
    FROM publication p
    JOIN commune ici ON ici.id = app.commune() AND ici.territoire_id = app.territoire()
    LEFT JOIN commune c ON c.id = p.commune_id AND c.territoire_id = p.territoire_id
   WHERE app.role() = 'public' AND app.commune() IS NOT NULL
     AND p.territoire_id = app.territoire()
     AND (p.type = 'evenement' OR p.agenda) AND p.statut = 'publiee'
     AND coalesce(p.fin, p.debut) >= now() - interval '1 day'
     AND ( (p.canal = 'commune' AND c.statut IN ('active', 'en_arrivee'))
        OR (p.canal = 'territoire' AND app.publication_pour_commune(p.id, app.commune())) )
   ORDER BY p.debut NULLS LAST, p.id
   LIMIT 300
$$;

REVOKE EXECUTE ON FUNCTION app.aimer_publication(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.aimer_publication(uuid, boolean) TO tav_app;
