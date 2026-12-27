-- Signalements clos : effacés 1 mois après la clôture au lieu d’un an
-- (demande du porteur, 27 décembre 2026 ; décision 0082). Le reste de la purge
-- est inchangé (migration 0060). Texte de la page « Données personnelles » mis
-- à jour dans la même PR (i18n/fr.json).

CREATE OR REPLACE FUNCTION app.purger_rgpd()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r jsonb := '{}'::jsonb;
  medias uuid[];
  n integer;
  cles text[];
BEGIN
  WITH d AS (DELETE FROM signalement
              WHERE statut IN ('resolu', 'rejete') AND clos_le < now() - interval '1 month'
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
