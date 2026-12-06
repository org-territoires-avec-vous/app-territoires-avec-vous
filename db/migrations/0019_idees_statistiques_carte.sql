-- Boîte à idées, fréquentation et carte des signalements (décision 0040),
-- sur le modèle de MAT.

-- 1. Idées : déposées sans compte, visibles tout de suite (comme MAT), votées,
-- suivies par la mairie (statut, commentaire). Masquer une idée la retire de
-- l’application sans la détruire.
CREATE TABLE idee (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  texte         text NOT NULL CHECK (char_length(texte) BETWEEN 5 AND 500),
  categorie     text NOT NULL CHECK (categorie IN ('cadre_de_vie', 'environnement', 'mobilite', 'culture_loisirs', 'solidarite', 'autre')),
  statut        text CHECK (statut IN ('etude', 'retenue', 'non_retenue')),
  commentaire   text CHECK (char_length(commentaire) <= 1000),
  votes         integer NOT NULL DEFAULT 0 CHECK (votes >= 0),
  masquee       boolean NOT NULL DEFAULT false,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, commune_id),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
CREATE INDEX ON idee (commune_id, cree_le);
ALTER TABLE idee ENABLE ROW LEVEL SECURITY;
ALTER TABLE idee FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_lire ON idee FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY admin_ecrire ON idee FOR ALL USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY public_lire ON idee FOR SELECT USING (app.public_voit(territoire_id, commune_id) AND NOT masquee);
-- L’habitant dépose une idée neuve, rien d’autre (ni statut, ni vote, ni réponse).
CREATE POLICY public_creer ON idee FOR INSERT WITH CHECK (
  app.role() = 'public' AND territoire_id = app.territoire() AND commune_id = app.commune()
  AND statut IS NULL AND commentaire IS NULL AND votes = 0 AND NOT masquee);

-- Un vote : +1, sur une idée visible de la commune de l’adresse.
CREATE FUNCTION app.voter_idee(p_idee uuid)
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE idee SET votes = votes + 1
   WHERE id = p_idee AND commune_id = app.commune() AND territoire_id = app.territoire()
     AND app.role() = 'public' AND NOT masquee
  RETURNING votes
$$;

-- 2. Fréquentation : compteurs agrégés par jour, sans identifiant (une visite
-- par appareil et par jour, décidée par l’application ; un écran ouvert).
CREATE FUNCTION app.compter(p_cle text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF app.role() <> 'public' OR app.commune() IS NULL OR p_cle !~ '^(visite|ecran:[a-z-]{1,30})$' THEN RETURN false; END IF;
  INSERT INTO statistique_jour AS s (territoire_id, commune_id, jour, cle, valeur)
  SELECT c.id_territoire, c.id, (now() AT TIME ZONE 'Europe/Paris')::date, p_cle, 1
    FROM (SELECT id, territoire_id AS id_territoire FROM commune WHERE id = app.commune() AND territoire_id = app.territoire()) c
  ON CONFLICT (commune_id, jour, cle) DO UPDATE SET valeur = s.valeur + 1;
  RETURN FOUND;
END $$;

-- 3. Carte des signalements (comme MAT) : position, catégorie, statut et date
-- seulement — ni description, ni photo, ni contact. Signalements non rejetés
-- des six derniers mois, résolus depuis moins de 30 jours.
CREATE FUNCTION app.signalements_carte()
RETURNS TABLE (latitude float8, longitude float8, categorie text, statut text, cree_le date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.latitude::float8, s.longitude::float8, c.libelle, s.statut::text, (s.cree_le AT TIME ZONE 'Europe/Paris')::date
    FROM signalement s JOIN signalement_categorie c ON c.id = s.categorie_id AND c.commune_id = s.commune_id
   WHERE app.role() = 'public' AND s.commune_id = app.commune() AND s.territoire_id = app.territoire()
     AND s.latitude IS NOT NULL AND s.longitude IS NOT NULL
     AND s.statut::text <> 'rejete' AND s.cree_le > now() - interval '180 days'
     AND (s.statut::text NOT IN ('resolu') OR s.clos_le IS NULL OR s.clos_le > now() - interval '30 days')
   ORDER BY s.cree_le DESC
   LIMIT 300
$$;

-- 4. Abonnés aux notifications de la commune, pour sa vue générale : un nombre,
-- jamais un abonnement (les abonnements restent hors de portée des admins).
CREATE FUNCTION app.abonnes_commune()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT count(*)::int FROM push_abonnement
   WHERE app.role() IN ('admin_commune', 'admin_territoire') AND app.commune() IS NOT NULL
     AND commune_id = app.commune() AND territoire_id = app.territoire() AND ma_commune AND echec_le IS NULL
$$;

DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON idee FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON statistique_jour FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

REVOKE EXECUTE ON FUNCTION app.voter_idee(uuid), app.compter(text), app.signalements_carte(), app.abonnes_commune() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.voter_idee(uuid), app.compter(text), app.signalements_carte(), app.abonnes_commune() TO tav_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON idee TO tav_app;
