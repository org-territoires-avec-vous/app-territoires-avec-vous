-- =====================================================================
-- T20 — Formulaire d’arrivée (BF-61, BF-62 ; décision 0030).
-- Chaque étape validée est enregistrée (reprise du parcours) ; la date de
-- lancement donne le calendrier type ; la commune passe « active » par une
-- fonction, seulement depuis « en arrivée » et seulement la sienne.
-- =====================================================================

CREATE TABLE arrivee_etape (
  commune_id    uuid NOT NULL,
  territoire_id uuid NOT NULL REFERENCES territoire,
  etape         text NOT NULL CHECK (etape IN ('identite', 'adresse', 'admins', 'fiche', 'salles_services',
                                               'documents', 'faq', 'signalements', 'tuiles')),
  faite_le      timestamptz NOT NULL DEFAULT now(),
  par           uuid REFERENCES utilisateur,
  PRIMARY KEY (commune_id, etape),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TABLE commune_arrivee (
  commune_id    uuid PRIMARY KEY,
  territoire_id uuid NOT NULL REFERENCES territoire,
  lancement_le  date,
  terminee_le   timestamptz,
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['arrivee_etape', 'commune_arrivee'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY lire ON %I FOR SELECT USING (app.peut_lire(territoire_id, commune_id))', t);
    EXECUTE format('CREATE POLICY ecrire ON %I FOR ALL USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id))', t);
  END LOOP;
  -- Fonction d’entrée ci-dessous (propriétaire) : la mairie ne modifie pas la
  -- table commune, seule cette fonction la fait passer « active ».
  EXECUTE format('CREATE POLICY fonctions_entree_lire ON commune FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree_activer ON commune FOR UPDATE TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- Vrai si la commune du contexte est passée « active » ; faux sinon (pas en
-- arrivée, ou rôle sans commune). Les étapes obligatoires sont vérifiées par
-- l’appelant, dans la même transaction.
CREATE FUNCTION app.terminer_arrivee()
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH u AS (
    UPDATE commune SET statut = 'active'
     WHERE id = app.commune() AND territoire_id = app.territoire()
       AND app.role() IN ('admin_commune', 'admin_territoire') AND statut = 'en_arrivee'
    RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u)
$$;
REVOKE EXECUTE ON FUNCTION app.terminer_arrivee() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.terminer_arrivee() TO tav_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON arrivee_etape, commune_arrivee TO tav_app;
