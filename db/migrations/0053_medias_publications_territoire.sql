-- Photos et vidéo des actualités de l’intercommunalité (décision 0041,
-- complément du 18 décembre 2026) : les mêmes médias que les communes.
--
-- Un média de l’intercommunalité n’a pas de commune (commune_id NULL), il est
-- rangé sous t/{siren}/territoire/. On lève l’interdiction d’une vidéo sans
-- commune. La FK composite (video_media, commune_id) reste celle des communes ;
-- pour une publication du territoire (commune_id NULL) elle ne contrôle rien
-- (MATCH SIMPLE), et une FK sur le seul territoire est refusée par la règle des
-- FK composites (schema.test.js) : la route vérifie donc que la vidéo est un
-- média public de l’intercommunalité, comme elle le fait pour les photos
-- (tableau sans FK, quel que soit le canal).
ALTER TABLE publication DROP CONSTRAINT publication_video_commune;
-- L’engagement d’accessibilité reste exigé par la base (publication_video_engagement).

-- Agenda du territoire : les photos d’une manifestation de l’intercommunalité
-- (commune_id NULL des deux côtés) ne passaient pas la jointure « = ».
CREATE OR REPLACE FUNCTION app.agenda_territoire()
RETURNS TABLE (id uuid, canal canal, commune_id uuid, commune text, titre text, corps text, debut timestamptz, fin timestamptz,
               lieu text, importe boolean, distance_km numeric, photos jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.canal, p.commune_id, c.nom, p.titre, p.corps, p.debut, p.fin, p.lieu, p.source_ical IS NOT NULL,
         CASE WHEN p.commune_id = app.commune() THEN 0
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
     AND p.type = 'evenement' AND p.statut = 'publiee'
     AND coalesce(p.fin, p.debut) >= now() - interval '1 day'
     AND ( (p.canal = 'commune' AND c.statut IN ('active', 'en_arrivee'))
        OR (p.canal = 'territoire' AND app.publication_pour_commune(p.id, app.commune())) )
   ORDER BY p.debut NULLS LAST, p.id
   LIMIT 300
$$;
