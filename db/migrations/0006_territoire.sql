-- =====================================================================
-- T08 — Ce que l’admin du territoire ne peut pas faire (décision 0012, BF-06) :
--   • publier dans le fil d’une commune (INSERT canal 'commune') ;
--   • imposer quoi que ce soit sur l’accueil d’une commune (tuiles, bandeau
--     du territoire, relais d’une publication dans le fil communal) ;
--   • créer un super-admin (déjà refusé par la politique de role_attribution).
-- Son intervention (BF-03 : lecture, modération, remplacement d’un admin
-- absent) passe par une route qui pose app.commune_id et journalise.
-- =====================================================================

-- Publications du fil communal : création réservée à la commune (et au système) ;
-- l’admin du territoire peut modérer (modifier, archiver, supprimer) en intervention.
DROP POLICY ecrire_commune ON publication;
CREATE POLICY creer_commune ON publication FOR INSERT
  WITH CHECK (canal = 'commune' AND app.role() IN ('admin_commune', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY moderer_commune ON publication FOR UPDATE
  USING (canal = 'commune' AND app.role() IN ('admin_commune', 'admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, commune_id))
  WITH CHECK (canal = 'commune' AND app.role() IN ('admin_commune', 'admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY supprimer_commune ON publication FOR DELETE
  USING (canal = 'commune' AND app.role() IN ('admin_commune', 'admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, commune_id));

-- Accueil de la commune : tuiles, bandeau du territoire, relais. La commune seule.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tuile', 'commune_preference', 'publication_relai'] LOOP
    EXECUTE format('DROP POLICY admin_ecrire ON %I', t);
    EXECUTE format($p$CREATE POLICY commune_ecrire ON %I FOR ALL
      USING (app.role() IN ('admin_commune', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, commune_id))
      WITH CHECK (app.role() IN ('admin_commune', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, commune_id))$p$, t);
  END LOOP;
END $$;

-- Cibles d’une publication du territoire : posées par l’admin du territoire
-- (la publication et la commune visée sont du même territoire : FK composites).
DROP POLICY admin_ecrire ON publication_cible;
CREATE POLICY territoire_ecrire ON publication_cible FOR ALL
  USING (app.role() IN ('admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() IN ('admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, NULL));

-- Visibilité publique d’une publication ciblée. La politique d’origine testait
-- l’absence de cible SOUS la RLS de publication_cible, où le public ne voit que
-- les cibles de sa propre commune : une publication visant A seule paraissait
-- « sans cible » à B, donc destinée à tous. Le test se fait désormais hors RLS,
-- par une fonction d’entrée qui ne répond que par oui ou non.
DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON publication_cible FOR SELECT TO %I USING (true)', current_user);
END $$;

CREATE FUNCTION app.publication_pour_commune(p_publication uuid, p_commune uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT NOT EXISTS (SELECT 1 FROM publication_cible WHERE publication_id = p_publication)
      OR EXISTS (SELECT 1 FROM publication_cible WHERE publication_id = p_publication AND commune_id = p_commune)
$$;
REVOKE EXECUTE ON FUNCTION app.publication_pour_commune(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.publication_pour_commune(uuid, uuid) TO tav_app;

DROP POLICY public_lire ON publication;
CREATE POLICY public_lire ON publication FOR SELECT USING (
  app.role() = 'public' AND statut = 'publiee' AND territoire_id = app.territoire()
  AND ( commune_id = app.commune()
     OR (canal = 'territoire' AND app.publication_pour_commune(id, app.commune())) )
);
