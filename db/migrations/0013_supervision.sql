-- =====================================================================
-- T19 — Supervision (BF-50, BF-51, BF-52 ; décision 0028).
-- Mail quotidien au super-admin, alertes immédiates (une seule par clé, même
-- à plusieurs instances), remontée des anomalies depuis les espaces admin.
-- =====================================================================

-- Destinataires : les super-admins actifs. Lus par une fonction : un admin de
-- commune qui remonte une anomalie ne lit pas les rôles de la plateforme.
CREATE FUNCTION app.emails_super_admins()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(array_agg(DISTINCT u.email ORDER BY u.email), '{}')
    FROM role_attribution r JOIN utilisateur u ON u.id = r.utilisateur_id
   WHERE r.role = 'super_admin' AND u.actif
$$;

-- Alertes déjà envoyées : une clé (« mistral-80:2026-12 », « base-90:2026-12-05 »…)
-- ne part qu’une fois, quel que soit le nombre d’instances.
CREATE TABLE alerte_envoyee (
  cle  text PRIMARY KEY,
  le   timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE alerte_envoyee ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerte_envoyee FORCE ROW LEVEL SECURITY;
CREATE POLICY super_lire ON alerte_envoyee FOR SELECT USING (app.role() = 'super_admin');

DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON alerte_envoyee FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- Vrai si la clé est nouvelle (l’alerte est à envoyer), faux sinon.
CREATE FUNCTION app.alerte_a_envoyer(p_cle text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH n AS (INSERT INTO alerte_envoyee (cle) VALUES (p_cle) ON CONFLICT DO NOTHING RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM n)
$$;

-- Une alerte dont l’envoi a échoué redevient à envoyer.
CREATE FUNCTION app.alerte_annuler(p_cle text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM alerte_envoyee WHERE cle = p_cle
$$;

REVOKE EXECUTE ON FUNCTION app.emails_super_admins(), app.alerte_a_envoyer(text), app.alerte_annuler(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.emails_super_admins(), app.alerte_a_envoyer(text), app.alerte_annuler(text) TO tav_app;
