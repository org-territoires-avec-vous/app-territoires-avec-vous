-- Vue générale de l’intercommunalité et de la plateforme (porteur, 19 décembre
-- 2026) : les abonnés aux notifications, par commune. Un nombre, jamais un
-- abonnement (les abonnements restent hors de portée des admins, comme pour
-- app.abonnes_commune). Intercommunalité : ses communes ; super-admin : toutes.
CREATE FUNCTION app.abonnes_par_commune()
RETURNS TABLE (commune_id uuid, ma_commune integer, mon_territoire integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.commune_id, count(*) FILTER (WHERE a.ma_commune)::int, count(*) FILTER (WHERE a.mon_territoire)::int
    FROM push_abonnement a
   WHERE a.echec_le IS NULL
     AND (app.role() = 'super_admin' OR (app.role() = 'admin_territoire' AND a.territoire_id = app.territoire()))
   GROUP BY a.commune_id
$$;

REVOKE EXECUTE ON FUNCTION app.abonnes_par_commune() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.abonnes_par_commune() TO tav_app;
