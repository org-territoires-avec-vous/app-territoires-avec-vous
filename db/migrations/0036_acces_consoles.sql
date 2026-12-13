-- =====================================================================
-- Accès aux consoles (décision 0061) : code à 6 chiffres, choix de la console.
--
-- 1. Code de connexion. Le mail porte, en plus du lien, un code à 6 chiffres
--    à taper dans la page qui l’a demandé : la session s’ouvre dans le
--    navigateur de l’élu, pas dans celui de sa messagerie (le lien ouvert
--    depuis Gmail ou Outlook laissait la session dans leur navigateur intégré).
--    Le code n’est valable qu’avec le jeton de la demande, que seule la page
--    qui l’a faite détient (`demande_hash`) ; 5 essais faux l’annulent.
-- 2. Choix de la console. Sur l’adresse d’une commune, l’admin de la commune
--    qui est aussi admin de l’intercommunalité choisit sa console ; le choix
--    (cookie tav_console) ne fait qu’ordonner des rôles qu’il détient déjà.
-- 3. app.mes_consoles : les consoles de l’admin connecté, avec leur adresse.
-- =====================================================================

ALTER TABLE lien_connexion
  ADD COLUMN demande_hash bytea,
  ADD COLUMN code_hash    bytea,
  ADD COLUMN essais       smallint NOT NULL DEFAULT 0;
CREATE INDEX ON lien_connexion (demande_hash) WHERE demande_hash IS NOT NULL;

-- Le nom du territoire, pour app.mes_consoles (lu par le propriétaire seul).
DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON territoire FOR SELECT TO %I USING (true)', current_user);
END $$;

-- Rôle sur une adresse, avec une préférence facultative (admin_commune ou
-- admin_territoire) : sans préférence, l’ordre reste commune > territoire.
DROP FUNCTION app.role_sur_adresse(uuid, uuid, uuid, boolean);
CREATE FUNCTION app.role_sur_adresse(p_utilisateur uuid, p_territoire uuid, p_commune uuid, p_plateforme boolean,
                                     p_prefere text DEFAULT NULL)
RETURNS TABLE (role text, territoire_id uuid, commune_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT ra.role::text, ra.territoire_id, ra.commune_id
    FROM role_attribution ra JOIN utilisateur u ON u.id = ra.utilisateur_id AND u.actif
   WHERE ra.utilisateur_id = p_utilisateur
     AND CASE WHEN p_plateforme THEN ra.role = 'super_admin'
              ELSE (ra.role = 'admin_commune' AND ra.commune_id = p_commune AND ra.territoire_id = p_territoire)
                OR (ra.role = 'admin_territoire' AND ra.territoire_id = p_territoire) END
   ORDER BY coalesce(ra.role::text = p_prefere, false) DESC,
            CASE ra.role WHEN 'admin_commune' THEN 1 WHEN 'admin_territoire' THEN 2 ELSE 3 END
   LIMIT 1
$$;

DROP FUNCTION app.session_admin(bytea, text, uuid, uuid, boolean);
CREATE FUNCTION app.session_admin(p_hash bytea, p_adresse text, p_territoire uuid, p_commune uuid, p_plateforme boolean,
                                  p_prefere text DEFAULT NULL)
RETURNS TABLE (utilisateur_id uuid, role text, territoire_id uuid, commune_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u uuid;
BEGIN
  UPDATE session s SET expire_le = now() + interval '30 days'
   WHERE s.jeton_hash = p_hash AND s.hote = lower(p_adresse)
     AND s.revoquee_le IS NULL AND s.expire_le > now()
  RETURNING s.utilisateur_id INTO u;
  IF u IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT u, r.role, r.territoire_id, r.commune_id
    FROM app.role_sur_adresse(u, p_territoire, p_commune, p_plateforme, p_prefere) r;
END $$;

-- Demande : le lien (jeton) et le code (lié au jeton de la demande).
DROP FUNCTION app.demander_lien(text, text, text, uuid, uuid, boolean, bytea, int, int);
CREATE FUNCTION app.demander_lien(p_email text, p_ip text, p_adresse text, p_territoire uuid, p_commune uuid,
                                  p_plateforme boolean, p_jeton_hash bytea, p_max_email int, p_max_ip int,
                                  p_demande_hash bytea, p_code text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  k_email bytea := sha256(convert_to('email:' || lower(trim(p_email)), 'UTF8'));
  k_ip    bytea := sha256(convert_to('ip:' || coalesce(p_ip, ''), 'UTF8'));
  u uuid;
BEGIN
  IF p_code !~ '^[0-9]{6}$' THEN RAISE EXCEPTION 'code de connexion mal formé'; END IF;
  DELETE FROM limite_connexion WHERE le < now() - interval '1 hour';
  INSERT INTO limite_connexion (cle) VALUES (k_email), (k_ip);
  IF (SELECT count(*) FROM limite_connexion WHERE cle = k_email) > p_max_email
     OR (SELECT count(*) FROM limite_connexion WHERE cle = k_ip) > p_max_ip THEN
    RETURN 'limite';
  END IF;
  SELECT id INTO u FROM utilisateur WHERE email = lower(trim(p_email)) AND actif;
  IF u IS NULL OR NOT EXISTS (SELECT 1 FROM app.role_sur_adresse(u, p_territoire, p_commune, p_plateforme)) THEN
    RETURN 'rien';
  END IF;
  INSERT INTO lien_connexion (jeton_hash, utilisateur_id, hote, expire_le, demande_hash, code_hash)
  VALUES (p_jeton_hash, u, lower(p_adresse), now() + interval '15 minutes',
          p_demande_hash, sha256(p_demande_hash || convert_to(p_code, 'UTF8')));
  RETURN 'envoyer';
END $$;

-- Code saisi dans la page de la demande. Bon code ⇒ session (le lien est
-- consommé avec). Mauvais code ⇒ un essai de plus ; au 5ᵉ, la demande tombe.
CREATE FUNCTION app.consommer_code(p_demande_hash bytea, p_code text, p_hote text, p_session_hash bytea)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE l record;
BEGIN
  SELECT lc.jeton_hash, lc.utilisateur_id, lc.code_hash INTO l
    FROM lien_connexion lc JOIN utilisateur ut ON ut.id = lc.utilisateur_id AND ut.actif
   WHERE lc.demande_hash = p_demande_hash AND lc.hote = lower(p_hote)
     AND lc.utilise_le IS NULL AND lc.expire_le > now() AND lc.essais < 5
   FOR UPDATE OF lc;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_code !~ '^[0-9]{6}$' OR sha256(p_demande_hash || convert_to(p_code, 'UTF8')) <> l.code_hash THEN
    UPDATE lien_connexion SET essais = essais + 1 WHERE jeton_hash = l.jeton_hash;
    RETURN NULL;
  END IF;
  UPDATE lien_connexion SET utilise_le = now() WHERE jeton_hash = l.jeton_hash;
  INSERT INTO session (jeton_hash, utilisateur_id, hote, expire_le)
  VALUES (p_session_hash, l.utilisateur_id, lower(p_hote), now() + interval '30 days');
  UPDATE utilisateur SET vu_le = now() WHERE id = l.utilisateur_id;
  RETURN l.utilisateur_id;
END $$;

-- Les consoles de l’admin connecté sur cette adresse : chacune avec son nom et
-- une adresse où l’ouvrir (domaine propre d’abord). Le super-admin n’a pas
-- d’adresse ici : la plateforme est une configuration (PLATFORM_ADMIN_HOST).
-- Rien sans session valide : tav_app ne lit pas les rôles d’un autre.
CREATE FUNCTION app.mes_consoles(p_hash bytea, p_adresse text)
RETURNS TABLE (role text, territoire_id uuid, commune_id uuid, nom text, hote text, chemin text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH u AS (
    SELECT s.utilisateur_id FROM session s JOIN utilisateur ut ON ut.id = s.utilisateur_id AND ut.actif
     WHERE s.jeton_hash = p_hash AND s.hote = lower(p_adresse) AND s.revoquee_le IS NULL AND s.expire_le > now()
  )
  SELECT ra.role::text, ra.territoire_id, ra.commune_id,
         CASE ra.role WHEN 'admin_commune' THEN c.nom WHEN 'admin_territoire' THEN t.nom END,
         d.hote, d.chemin
    FROM role_attribution ra
    JOIN u ON u.utilisateur_id = ra.utilisateur_id
    LEFT JOIN commune c ON c.id = ra.commune_id
    LEFT JOIN territoire t ON t.id = ra.territoire_id
    LEFT JOIN LATERAL (
      SELECT dm.hote, dm.chemin FROM domaine dm JOIN commune cm ON cm.id = dm.commune_id
       WHERE ra.role <> 'super_admin' AND dm.territoire_id = ra.territoire_id
         AND cm.statut IN ('active', 'en_arrivee')
         AND (ra.role = 'admin_territoire' OR dm.commune_id = ra.commune_id)
       ORDER BY (dm.type = 'propre') DESC, dm.cree_le, dm.hote, dm.chemin LIMIT 1
    ) d ON true
   ORDER BY CASE ra.role WHEN 'admin_commune' THEN 1 WHEN 'admin_territoire' THEN 2 ELSE 3 END, 4
$$;

REVOKE EXECUTE ON FUNCTION app.role_sur_adresse(uuid, uuid, uuid, boolean, text),
  app.session_admin(bytea, text, uuid, uuid, boolean, text),
  app.demander_lien(text, text, text, uuid, uuid, boolean, bytea, int, int, bytea, text),
  app.consommer_code(bytea, text, text, bytea), app.mes_consoles(bytea, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.session_admin(bytea, text, uuid, uuid, boolean, text),
  app.demander_lien(text, text, text, uuid, uuid, boolean, bytea, int, int, bytea, text),
  app.consommer_code(bytea, text, text, bytea), app.mes_consoles(bytea, text) TO tav_app;
