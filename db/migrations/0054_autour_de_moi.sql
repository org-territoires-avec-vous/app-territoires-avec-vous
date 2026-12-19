-- =====================================================================
-- « Autour de moi » partout (décision 0075, T33) : marchés, services du
-- territoire, événements et agenda du territoire mesurent leurs distances
-- depuis un POINT, comme les carburants (0033) et les bus et trains (0048).
--
-- La position du téléphone arrive ARRONDIE à deux décimales (≈ 1 km), jamais
-- enregistrée : elle n’est qu’un paramètre de lecture. Sans point, rien ne
-- change (distance depuis la mairie de l’adresse, 0 pour la commune de
-- l’adresse). Avec un point, toutes les distances se mesurent depuis lui,
-- y compris celles de la commune de l’adresse. Le rayon reste celui de la
-- mairie (un seul réglage, décision 0058). Le périmètre lu est inchangé :
-- même contexte public, mêmes communes servies, même territoire.
-- =====================================================================

-- Marchés du territoire (T27).
DROP FUNCTION app.marches_territoire();
CREATE FUNCTION app.marches_territoire(p_latitude numeric DEFAULT NULL, p_longitude numeric DEFAULT NULL)
RETURNS TABLE (id uuid, commune_id uuid, commune text, nom text, lieu text, jours smallint[], heure_debut text, heure_fin text,
               du text, au text, distance_km numeric, annulations jsonb, source jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, m.commune_id, c.nom, m.nom, m.lieu, m.jours, to_char(m.heure_debut, 'HH24:MI'), to_char(m.heure_fin, 'HH24:MI'),
         to_char(m.du, 'YYYY-MM-DD'), to_char(m.au, 'YYYY-MM-DD'),
         CASE WHEN p_latitude IS NOT NULL AND p_longitude IS NOT NULL
                THEN app.distance_km(p_latitude, p_longitude, coalesce(m.latitude, c.latitude), coalesce(m.longitude, c.longitude))
              WHEN m.commune_id = ici.id THEN 0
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

-- Services intercommunaux (T26).
DROP FUNCTION app.services_territoire();
CREATE FUNCTION app.services_territoire(p_latitude numeric DEFAULT NULL, p_longitude numeric DEFAULT NULL)
RETURNS TABLE (id uuid, nom text, categorie text, description text, telephone text, email text, site text,
               horaires text, horaires_maj_le timestamptz, lieux jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.nom, s.categorie, s.description, s.telephone, s.email, s.site, s.horaires, s.horaires_maj_le,
         coalesce((SELECT jsonb_agg(jsonb_build_object(
                     'libelle', l.libelle, 'itinerant', l.itinerant,
                     'distance_km', CASE WHEN p_latitude IS NOT NULL AND p_longitude IS NOT NULL
                                           THEN app.distance_km(p_latitude, p_longitude, l.latitude, l.longitude)
                                         ELSE app.distance_km(ici.latitude, ici.longitude, l.latitude, l.longitude) END) ORDER BY l.ordre)
                     FROM service_lieu l WHERE l.service_id = s.id), '[]'::jsonb)
    FROM service_territoire s
    JOIN commune ici ON ici.id = app.commune() AND ici.territoire_id = app.territoire()
   WHERE app.role() = 'public' AND s.territoire_id = app.territoire()
     AND app.service_pour_commune(s.id, ici.id)
   ORDER BY s.categorie, s.nom
$$;

-- Agenda du territoire (0054) : avec un point, la distance va du point à la
-- mairie de la commune de la manifestation (c’est le seul lieu situé).
DROP FUNCTION app.agenda_territoire();
CREATE FUNCTION app.agenda_territoire(p_latitude numeric DEFAULT NULL, p_longitude numeric DEFAULT NULL)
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
     AND p.type = 'evenement' AND p.statut = 'publiee'
     AND coalesce(p.fin, p.debut) >= now() - interval '1 day'
     AND ( (p.canal = 'commune' AND c.statut IN ('active', 'en_arrivee'))
        OR (p.canal = 'territoire' AND app.publication_pour_commune(p.id, app.commune())) )
   ORDER BY p.debut NULLS LAST, p.id
   LIMIT 300
$$;

-- Événements des agendas OpenAgenda (0072) : avec un point, le centre est le
-- point (la position de la mairie n’est plus exigée) ; le rayon reste celui
-- de la mairie. Seuls les événements déjà lus pour le territoire existent.
DROP FUNCTION app.sorties_autour();
CREATE FUNCTION app.sorties_autour(p_latitude numeric DEFAULT NULL, p_longitude numeric DEFAULT NULL)
RETURNS TABLE (agenda_id uuid, agenda text, uid text, titre text, cle text, debut timestamptz, fin timestamptz,
               lieu text, ville text, lien text, distance_km numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH ici AS (
    SELECT CASE WHEN p_latitude IS NOT NULL AND p_longitude IS NOT NULL THEN p_latitude ELSE c.latitude END AS lat,
           CASE WHEN p_latitude IS NOT NULL AND p_longitude IS NOT NULL THEN p_longitude ELSE c.longitude END AS lon,
           coalesce((SELECT rayon_evenements_km FROM commune_preference WHERE commune_id = c.id), 15) AS rayon
      FROM commune c
     WHERE c.id = app.commune() AND c.territoire_id = app.territoire() AND app.role() = 'public'
  ), s AS (
    SELECT s.*, app.distance_km(ici.lat, ici.lon, s.latitude, s.longitude) AS d, ici.rayon
      FROM sortie s, ici
     WHERE ici.lat IS NOT NULL AND ici.lon IS NOT NULL
       AND s.territoire_id = app.territoire() AND coalesce(s.fin, s.debut) >= now()
  )
  SELECT s.agenda_id, a.nom, s.uid, s.titre, s.cle, s.debut, s.fin, s.lieu, s.ville, s.lien, s.d
    FROM s JOIN sortie_agenda a ON a.id = s.agenda_id AND a.territoire_id = s.territoire_id
   WHERE s.d <= s.rayon
   ORDER BY s.debut, a.cree_le, a.id, s.uid
   LIMIT 300
$$;

REVOKE EXECUTE ON FUNCTION app.marches_territoire(numeric, numeric), app.services_territoire(numeric, numeric),
  app.agenda_territoire(numeric, numeric), app.sorties_autour(numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.marches_territoire(numeric, numeric), app.services_territoire(numeric, numeric),
  app.agenda_territoire(numeric, numeric), app.sorties_autour(numeric, numeric) TO tav_app;
