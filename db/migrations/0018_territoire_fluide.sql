-- Le territoire, côté habitant (décision 0037) : passer d’une commune à
-- l’autre, suivre les actualités d’autres communes du territoire et en être
-- notifié. Contexte « public » d’une commune : sa RLS ne laisse rien voir des
-- autres ; deux fonctions d’entrée lisent le strict nécessaire, toujours dans
-- le territoire de l’adresse et pour les seules communes servies.

-- Communes suivies par un abonnement push : au plus 30, toutes du territoire
-- de l’abonnement (vérifié à l’écriture par app.enregistrer_abonnement ; un
-- tableau ne porte pas de clé étrangère).
ALTER TABLE push_abonnement
  ADD COLUMN communes_suivies uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(communes_suivies) <= 30);
CREATE INDEX ON push_abonnement USING gin (communes_suivies);

-- Les communes servies du territoire de l’adresse, avec leur adresse.
CREATE FUNCTION app.communes_du_territoire()
RETURNS TABLE (id uuid, nom text, hote text, chemin text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.nom, d.hote, d.chemin
    FROM commune c
    JOIN LATERAL (SELECT hote, chemin FROM domaine WHERE commune_id = c.id
                   ORDER BY (type = 'propre') DESC, cree_le LIMIT 1) d ON true
   WHERE app.role() = 'public' AND app.commune() IS NOT NULL
     AND c.territoire_id = app.territoire() AND c.statut IN ('active', 'en_arrivee')
   ORDER BY c.nom
$$;

-- Les actualités publiées des communes suivies : même territoire, communes
-- servies, jamais la commune de l’adresse (son fil a son onglet), photos
-- publiques seulement (clé d’objet et texte alternatif).
CREATE FUNCTION app.publications_suivies(p_communes uuid[])
RETURNS TABLE (id uuid, commune_id uuid, commune text, titre text, corps text, publie_le timestamptz, photos jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.commune_id, c.nom, p.titre, p.corps, p.publie_le,
         coalesce((SELECT jsonb_agg(jsonb_build_object('cle', m.cle_objet, 'alt', coalesce(m.texte_alt, '')) ORDER BY x.n)
                     FROM unnest(p.photos) WITH ORDINALITY x(media, n)
                     JOIN media m ON m.id = x.media AND m.commune_id = p.commune_id AND NOT m.prive), '[]'::jsonb)
    FROM publication p JOIN commune c ON c.id = p.commune_id AND c.territoire_id = p.territoire_id
   WHERE app.role() = 'public' AND app.commune() IS NOT NULL
     AND p.territoire_id = app.territoire() AND p.commune_id <> app.commune()
     AND p.commune_id = ANY (p_communes[1:30])
     AND p.canal = 'commune' AND p.type = 'actualite' AND p.statut = 'publiee'
     AND c.statut IN ('active', 'en_arrivee')
   ORDER BY p.publie_le DESC
   LIMIT 50
$$;

-- Abonnement : les communes suivies retenues sont celles du territoire,
-- servies, autres que la commune de l’adresse ; le reste est ignoré.
DROP FUNCTION app.enregistrer_abonnement(text, text, text, boolean, boolean);
CREATE FUNCTION app.enregistrer_abonnement(p_endpoint text, p_p256dh text, p_auth text, p_ma_commune boolean, p_mon_territoire boolean,
                                           p_suivies uuid[] DEFAULT '{}')
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int; s uuid[];
BEGIN
  IF app.role() <> 'public' OR app.commune() IS NULL THEN RETURN false; END IF;
  SELECT coalesce(array_agg(c.id ORDER BY c.nom), '{}') INTO s FROM commune c
   WHERE c.id = ANY (coalesce(p_suivies, '{}')) AND c.territoire_id = app.territoire()
     AND c.id <> app.commune() AND c.statut IN ('active', 'en_arrivee');
  INSERT INTO push_abonnement AS a (territoire_id, commune_id, endpoint, cle_p256dh, cle_auth, ma_commune, mon_territoire, communes_suivies)
  VALUES (app.territoire(), app.commune(), p_endpoint, p_p256dh, p_auth, p_ma_commune, p_mon_territoire, s[1:30])
  ON CONFLICT (endpoint) DO UPDATE SET cle_p256dh = EXCLUDED.cle_p256dh, cle_auth = EXCLUDED.cle_auth,
    ma_commune = EXCLUDED.ma_commune, mon_territoire = EXCLUDED.mon_territoire,
    communes_suivies = EXCLUDED.communes_suivies, echec_le = NULL
   WHERE a.commune_id = EXCLUDED.commune_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

-- Désabonnement volontaire : plus rien, communes suivies comprises.
CREATE OR REPLACE FUNCTION app.retirer_abonnement(p_endpoint text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF app.role() <> 'public' OR app.commune() IS NULL THEN RETURN false; END IF;
  UPDATE push_abonnement SET ma_commune = false, mon_territoire = false, communes_suivies = '{}'
   WHERE endpoint = p_endpoint AND commune_id = app.commune();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

-- La fonction d’entrée lit les médias publics (politique du propriétaire, décision 0018).
DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON media FOR SELECT TO %I USING (true)', current_user);
END $$;

REVOKE EXECUTE ON FUNCTION app.communes_du_territoire(), app.publications_suivies(uuid[]),
  app.enregistrer_abonnement(text, text, text, boolean, boolean, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.communes_du_territoire(), app.publications_suivies(uuid[]),
  app.enregistrer_abonnement(text, text, text, boolean, boolean, uuid[]) TO tav_app;
