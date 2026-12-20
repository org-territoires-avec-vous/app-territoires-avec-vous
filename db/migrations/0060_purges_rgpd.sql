-- Purges RGPD (docs/rgpd/README.md §2, décision 0082) : une durée annoncée aux
-- habitants n’est vraie que si une purge l’applique. Chaque jour :
--   - signalements résolus ou rejetés depuis plus d’un an (photo comprise) ;
--   - idées retenues ou non retenues depuis plus d’un an ;
--   - abonnements aux notifications en échec (404/410) depuis plus de 30 jours ;
--   - sessions et liens de connexion expirés ;
--   - journal des actions des admins de plus d’un an ;
--   - signalements d’anomalie de plus d’un an (capture comprise).
-- Les objets du stockage sont effacés ensuite par lib/purge-rgpd.js.

-- Date de la réponse de la mairie à une idée : posée à chaque changement de
-- statut. Les idées déjà tranchées repartent d’aujourd’hui (jamais effacées à
-- la mise en service sur une date reconstituée).
ALTER TABLE idee ADD COLUMN statut_le timestamptz;
UPDATE idee SET statut_le = now() WHERE statut IS NOT NULL;
CREATE FUNCTION app.idee_statut_le() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.statut IS DISTINCT FROM OLD.statut THEN
    NEW.statut_le := CASE WHEN NEW.statut IS NULL THEN NULL ELSE now() END;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER idee_statut_le BEFORE INSERT OR UPDATE OF statut ON idee FOR EACH ROW EXECUTE FUNCTION app.idee_statut_le();

-- RLS forcée (session et lien_connexion n’en ont pas) : la fonction de purge (propriétaire) ne supprime qu’avec une
-- politique qui l’y autorise, sinon « 0 ligne » sans erreur.
DO $$ BEGIN
  EXECUTE format('CREATE POLICY purge_rgpd ON signalement FOR DELETE TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY purge_rgpd ON media FOR DELETE TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY purge_rgpd ON journal_admin FOR DELETE TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY purge_rgpd ON anomalie FOR DELETE TO %I USING (true)', current_user);
  -- Lecture nécessaire au DELETE … WHERE / RETURNING.
  EXECUTE format('CREATE POLICY purge_rgpd_lire ON signalement FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY purge_rgpd_lire ON journal_admin FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY purge_rgpd_lire ON anomalie FOR SELECT TO %I USING (true)', current_user);
END $$;

-- Renvoie le nombre de lignes effacées par donnée, et les clés des objets du
-- stockage à effacer (après la transaction : un objet orphelin vaut mieux
-- qu’une ligne qui pointe vers rien).
CREATE FUNCTION app.purger_rgpd()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r jsonb := '{}'::jsonb;
  medias uuid[];
  n integer;
  cles text[];
BEGIN
  WITH d AS (DELETE FROM signalement
              WHERE statut IN ('resolu', 'rejete') AND clos_le < now() - interval '1 year'
             RETURNING photo_media)
  SELECT count(*)::int, array_agg(photo_media) FILTER (WHERE photo_media IS NOT NULL) INTO n, medias FROM d;
  r := r || jsonb_build_object('signalements', n);

  WITH d AS (DELETE FROM idee
              WHERE statut IN ('retenue', 'non_retenue') AND statut_le < now() - interval '1 year' RETURNING 1)
  SELECT count(*)::int INTO n FROM d;
  r := r || jsonb_build_object('idees', n);

  WITH d AS (DELETE FROM push_abonnement WHERE echec_le < now() - interval '30 days' RETURNING 1)
  SELECT count(*)::int INTO n FROM d;
  r := r || jsonb_build_object('abonnements', n);

  WITH d AS (DELETE FROM session WHERE expire_le < now() RETURNING 1)
  SELECT count(*)::int INTO n FROM d;
  r := r || jsonb_build_object('sessions', n);

  WITH d AS (DELETE FROM lien_connexion WHERE expire_le < now() RETURNING 1)
  SELECT count(*)::int INTO n FROM d;
  r := r || jsonb_build_object('liens', n);

  WITH d AS (DELETE FROM journal_admin WHERE le < now() - interval '1 year' RETURNING 1)
  SELECT count(*)::int INTO n FROM d;
  r := r || jsonb_build_object('journal', n);

  WITH d AS (DELETE FROM anomalie WHERE cree_le < now() - interval '1 year' RETURNING capture_media)
  SELECT count(*)::int, coalesce(medias, '{}') || coalesce(array_agg(capture_media) FILTER (WHERE capture_media IS NOT NULL), '{}')
    INTO n, medias FROM d;
  r := r || jsonb_build_object('anomalies', n);

  WITH d AS (DELETE FROM media WHERE id = ANY (coalesce(medias, '{}')) RETURNING cle_objet)
  SELECT coalesce(array_agg(cle_objet), '{}') INTO cles FROM d;
  RETURN r || jsonb_build_object('cles', to_jsonb(cles));
END $$;

REVOKE EXECUTE ON FUNCTION app.purger_rgpd() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.purger_rgpd() TO tav_app;
