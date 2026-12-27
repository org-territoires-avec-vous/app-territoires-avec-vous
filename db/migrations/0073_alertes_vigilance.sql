-- Alertes météo sur le téléphone (décision 0093, reprise de MAT) : l’habitant
-- choisit le niveau à partir duquel il est prévenu de la vigilance
-- Météo-France de son département. NULL = pas d’alerte météo (jamais activée
-- sans son geste).
ALTER TABLE push_abonnement ADD COLUMN vigilance_min smallint CHECK (vigilance_min BETWEEN 2 AND 4);

-- Dernière alerte envoyée par département : une alerte (niveau, phénomène, fin)
-- n’est envoyée qu’une fois, même à plusieurs instances. Aucune donnée
-- communale ni personnelle ; accès par fonction seulement.
CREATE TABLE vigilance_envoi (
  departement text PRIMARY KEY CHECK (departement ~ '^[0-9][0-9AB][0-9]?$'),
  signature   text NOT NULL CHECK (length(signature) <= 100),
  le          timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE vigilance_envoi ENABLE ROW LEVEL SECURITY;
ALTER TABLE vigilance_envoi FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON vigilance_envoi FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- Territoires et départements où quelqu’un attend une alerte : la tâche lit
-- ensuite les abonnés dans le contexte de chaque territoire, sous la RLS.
CREATE FUNCTION app.vigilance_a_suivre()
RETURNS TABLE (territoire_id uuid, departement text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT a.territoire_id, btrim(c.departement)
    FROM push_abonnement a JOIN commune c ON c.id = a.commune_id
   WHERE app.role() = 'aucun' AND a.vigilance_min IS NOT NULL AND a.echec_le IS NULL
     AND btrim(c.departement) ~ '^[0-9][0-9AB][0-9]?$'
   ORDER BY 2, 1
$$;

-- Réserve l’envoi d’une alerte : vrai pour une seule instance, et seulement si
-- elle diffère de la dernière envoyée pour ce département.
CREATE FUNCTION app.reserver_vigilance(p_departement text, p_signature text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF app.role() <> 'aucun' THEN RETURN false; END IF;
  INSERT INTO vigilance_envoi AS v (departement, signature) VALUES (p_departement, p_signature)
  ON CONFLICT (departement) DO UPDATE SET signature = EXCLUDED.signature, le = now()
   WHERE v.signature <> EXCLUDED.signature;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

-- Abonnement : le niveau s’ajoute (le reste est inchangé, migration 0018).
DROP FUNCTION app.enregistrer_abonnement(text, text, text, boolean, boolean, uuid[]);
CREATE FUNCTION app.enregistrer_abonnement(p_endpoint text, p_p256dh text, p_auth text, p_ma_commune boolean, p_mon_territoire boolean,
                                           p_suivies uuid[] DEFAULT '{}', p_vigilance_min smallint DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int; s uuid[];
BEGIN
  IF app.role() <> 'public' OR app.commune() IS NULL THEN RETURN false; END IF;
  SELECT coalesce(array_agg(c.id ORDER BY c.nom), '{}') INTO s FROM commune c
   WHERE c.id = ANY (coalesce(p_suivies, '{}')) AND c.territoire_id = app.territoire()
     AND c.id <> app.commune() AND c.statut IN ('active', 'en_arrivee');
  INSERT INTO push_abonnement AS a (territoire_id, commune_id, endpoint, cle_p256dh, cle_auth, ma_commune, mon_territoire, communes_suivies, vigilance_min)
  VALUES (app.territoire(), app.commune(), p_endpoint, p_p256dh, p_auth, p_ma_commune, p_mon_territoire, s[1:30], p_vigilance_min)
  ON CONFLICT (endpoint) DO UPDATE SET cle_p256dh = EXCLUDED.cle_p256dh, cle_auth = EXCLUDED.cle_auth,
    ma_commune = EXCLUDED.ma_commune, mon_territoire = EXCLUDED.mon_territoire,
    communes_suivies = EXCLUDED.communes_suivies, vigilance_min = EXCLUDED.vigilance_min, echec_le = NULL
   WHERE a.commune_id = EXCLUDED.commune_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

CREATE OR REPLACE FUNCTION app.retirer_abonnement(p_endpoint text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF app.role() <> 'public' OR app.commune() IS NULL THEN RETURN false; END IF;
  UPDATE push_abonnement SET ma_commune = false, mon_territoire = false, communes_suivies = '{}', vigilance_min = NULL
   WHERE endpoint = p_endpoint AND commune_id = app.commune();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

REVOKE EXECUTE ON FUNCTION app.vigilance_a_suivre(), app.reserver_vigilance(text, text),
  app.enregistrer_abonnement(text, text, text, boolean, boolean, uuid[], smallint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.vigilance_a_suivre(), app.reserver_vigilance(text, text),
  app.enregistrer_abonnement(text, text, text, boolean, boolean, uuid[], smallint) TO tav_app;
