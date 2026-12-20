-- Limites de débit en base (décision 0078) : un compteur partagé par toutes les
-- instances. En mémoire, chaque instance avait le sien : à trois instances
-- (décision 0053, pics), chaque limite était multipliée par trois.
--
-- Rien d’identifiant n’est gardé : la clé (nom de la limite, adresse IP,
-- commune) n’est stockée qu’en empreinte SHA-256 salée, le sel étant tiré au
-- hasard ici et jamais lu par l’application. Les lignes s’effacent d’elles-mêmes
-- (tâche horaire) deux fenêtres après leur début.

CREATE TABLE limite_debit_sel (
  sel text PRIMARY KEY
);
ALTER TABLE limite_debit_sel ENABLE ROW LEVEL SECURITY;
ALTER TABLE limite_debit_sel FORCE ROW LEVEL SECURITY;

CREATE TABLE limite_debit (
  cle      text        NOT NULL,          -- empreinte salée, jamais l’adresse IP
  fenetre  timestamptz NOT NULL,          -- début de la fenêtre fixe
  compte   integer     NOT NULL DEFAULT 0,
  expire   timestamptz NOT NULL,          -- fin de la fenêtre suivante : au-delà, inutile
  PRIMARY KEY (cle, fenetre)
);
ALTER TABLE limite_debit ENABLE ROW LEVEL SECURITY;
ALTER TABLE limite_debit FORCE ROW LEVEL SECURITY;
CREATE INDEX limite_debit_expire ON limite_debit (expire);

-- Seules les fonctions d’entrée (propriétaire) y touchent ; personne ne les lit.
DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON limite_debit_sel FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON limite_debit FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- Le sel, tiré une fois (après la politique : la RLS est forcée).
INSERT INTO limite_debit_sel (sel) VALUES (gen_random_uuid()::text || gen_random_uuid()::text);

-- Vrai si la demande passe (et elle est comptée), faux si la limite est
-- atteinte (rien n’est compté). Fenêtre glissante approchée : le compte de la
-- fenêtre en cours, plus celui de la précédente pondéré par la part qui
-- recouvre encore la fenêtre glissante — sans quoi on passerait 2 × max à
-- cheval sur deux fenêtres.
CREATE FUNCTION app.limite_debit(p_cle text, p_max integer, p_fenetre_s integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t         double precision := extract(epoch FROM clock_timestamp());
  debut     timestamptz;
  part      double precision;
  empreinte text;
  precedent integer;
  courant   integer;
BEGIN
  IF p_cle IS NULL OR p_cle = '' OR p_max IS NULL OR p_max < 1 OR p_fenetre_s IS NULL OR p_fenetre_s < 1 THEN
    RAISE EXCEPTION 'limite_debit : arguments invalides';
  END IF;
  debut := to_timestamp(floor(t / p_fenetre_s) * p_fenetre_s);
  part := (t - extract(epoch FROM debut)) / p_fenetre_s;
  SELECT encode(sha256(convert_to(s.sel || '|' || p_fenetre_s || '|' || p_cle, 'UTF8')), 'hex')
    INTO empreinte FROM limite_debit_sel s;

  SELECT compte INTO precedent FROM limite_debit
   WHERE cle = empreinte AND fenetre = debut - make_interval(secs => p_fenetre_s);
  INSERT INTO limite_debit (cle, fenetre, compte, expire)
  VALUES (empreinte, debut, 0, debut + make_interval(secs => 2 * p_fenetre_s))
  ON CONFLICT (cle, fenetre) DO NOTHING;
  SELECT compte INTO courant FROM limite_debit WHERE cle = empreinte AND fenetre = debut FOR UPDATE;

  IF courant + coalesce(precedent, 0) * (1 - part) >= p_max THEN
    RETURN false;
  END IF;
  UPDATE limite_debit SET compte = compte + 1 WHERE cle = empreinte AND fenetre = debut;
  RETURN true;
END $$;

-- Tâche horaire : les fenêtres finies ne servent plus à rien.
CREATE FUNCTION app.limite_debit_purger()
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH d AS (DELETE FROM limite_debit WHERE expire < clock_timestamp() RETURNING 1)
  SELECT count(*)::integer FROM d
$$;

REVOKE EXECUTE ON FUNCTION app.limite_debit(text, integer, integer), app.limite_debit_purger() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.limite_debit(text, integer, integer), app.limite_debit_purger() TO tav_app;
