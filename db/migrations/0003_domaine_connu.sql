-- T05 — Le proxy TLS ne délivre un certificat qu’aux domaines présents en base.
-- Appelée sans contexte (avant toute résolution) : SECURITY DEFINER, lecture sous
-- la politique fonctions_entree du propriétaire (décision 0018).
CREATE FUNCTION app.domaine_connu(p_hote text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM domaine WHERE hote = lower(p_hote))
$$;
REVOKE EXECUTE ON FUNCTION app.domaine_connu(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.domaine_connu(text) TO tav_app;
