-- =====================================================================
-- Transmettre un signalement à l’intercommunalité (décision 0056, T25).
--
-- Le signalement reste à la mairie, qui le transmet par e-mail à l’adresse
-- que l’intercommunalité a saisie une fois. L’intercommunalité ne lit aucun
-- signalement : la RLS ne change pas.
-- =====================================================================

-- L’adresse « Signalements transmis par les mairies », lue par les mairies du
-- territoire (politique « lire » de territoire), écrite par l’intercommunalité
-- seulement, par une fonction d’entrée (la table n’est modifiable que par le
-- super-admin). NULL = pas d’adresse : la transmission est impossible.
ALTER TABLE territoire ADD COLUMN email_signalements text
  CHECK (email_signalements ~ '^[^\s@,]{1,64}@[^\s@,]{1,253}\.[^\s@,]+$');

CREATE FUNCTION app.regler_email_signalements(p_email text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE territoire SET email_signalements = nullif(btrim(p_email), '')
   WHERE id = app.territoire() AND app.role() IN ('admin_territoire', 'super_admin')
  RETURNING true
$$;

DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree_regler ON territoire FOR UPDATE TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- La transmission est un événement du signalement : à qui, quand, par qui
-- (auteur_id). Elle ne sort jamais vers l’habitant (le suivi ne lit que la
-- réponse publique).
ALTER TABLE signalement_evenement ADD COLUMN transmis_a text;

REVOKE EXECUTE ON FUNCTION app.regler_email_signalements(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.regler_email_signalements(text) TO tav_app;
