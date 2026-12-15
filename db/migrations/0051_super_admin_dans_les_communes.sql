-- =====================================================================
-- Le super-admin entre dans la console de chaque mairie (décision 0071).
--
-- Demande du porteur (15 décembre 2026) : contrôler la mise en place de
-- chaque commune depuis sa propre console, sans s’y faire inviter.
--
-- 1. app.role_sur_adresse : sur l’adresse d’une commune, un super-admin
--    obtient le rôle admin_commune de CETTE commune (ou admin_territoire de
--    son territoire, s’il le choisit), marqué « controle ». Un rôle réel
--    passe toujours avant : le maire qui est aussi super-admin reste maire.
--    Le contexte RLS est celui de la mairie : il voit et fait ce qu’elle voit
--    et fait, ni plus ni moins (aucune politique n’est élargie).
-- 2. app.session_admin renvoie ce marqueur : l’application l’affiche et
--    journalise chaque action comme une intervention.
-- 3. app.mes_consoles : sur l’adresse d’une commune, la console de la mairie
--    et celle de l’intercommunalité s’ajoutent pour le super-admin.
-- 4. app.passage_console : depuis la plateforme, un lien de connexion
--    (15 minutes, usage unique) vers la console d’une commune, sans e-mail ;
--    exige une session super-admin valide sur la plateforme.
-- =====================================================================

DROP FUNCTION app.role_sur_adresse(uuid, uuid, uuid, boolean, text);
CREATE FUNCTION app.role_sur_adresse(p_utilisateur uuid, p_territoire uuid, p_commune uuid, p_plateforme boolean,
                                     p_prefere text DEFAULT NULL)
RETURNS TABLE (role text, territoire_id uuid, commune_id uuid, controle boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT x.role, x.territoire_id, x.commune_id, x.controle FROM (
    SELECT ra.role::text AS role, ra.territoire_id, ra.commune_id, false AS controle,
           CASE ra.role WHEN 'admin_commune' THEN 1 WHEN 'admin_territoire' THEN 2 ELSE 3 END AS rang
      FROM role_attribution ra JOIN utilisateur u ON u.id = ra.utilisateur_id AND u.actif
     WHERE ra.utilisateur_id = p_utilisateur
       AND CASE WHEN p_plateforme THEN ra.role = 'super_admin'
                ELSE (ra.role = 'admin_commune' AND ra.commune_id = p_commune AND ra.territoire_id = p_territoire)
                  OR (ra.role = 'admin_territoire' AND ra.territoire_id = p_territoire) END
    UNION ALL
    -- Contrôle du super-admin : la commune doit être celle de l’adresse, dans son territoire.
    SELECT v.role, p_territoire, CASE WHEN v.role = 'admin_commune' THEN p_commune END, true, v.rang
      FROM role_attribution ra JOIN utilisateur u ON u.id = ra.utilisateur_id AND u.actif
      CROSS JOIN (VALUES ('admin_commune', 1), ('admin_territoire', 2)) v(role, rang)
     WHERE NOT p_plateforme AND ra.utilisateur_id = p_utilisateur AND ra.role = 'super_admin'
       AND EXISTS (SELECT 1 FROM commune c WHERE c.id = p_commune AND c.territoire_id = p_territoire)
  ) x
  ORDER BY coalesce(x.role = p_prefere, false) DESC, x.controle, x.rang
  LIMIT 1
$$;

DROP FUNCTION app.session_admin(bytea, text, uuid, uuid, boolean, text);
CREATE FUNCTION app.session_admin(p_hash bytea, p_adresse text, p_territoire uuid, p_commune uuid, p_plateforme boolean,
                                  p_prefere text DEFAULT NULL)
RETURNS TABLE (utilisateur_id uuid, role text, territoire_id uuid, commune_id uuid, controle boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u uuid;
BEGIN
  UPDATE session s SET expire_le = now() + interval '365 days'
   WHERE s.jeton_hash = p_hash AND s.hote = lower(p_adresse)
     AND s.revoquee_le IS NULL AND s.expire_le > now()
  RETURNING s.utilisateur_id INTO u;
  IF u IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT u, r.role, r.territoire_id, r.commune_id, r.controle
    FROM app.role_sur_adresse(u, p_territoire, p_commune, p_plateforme, p_prefere) r;
END $$;

DROP FUNCTION app.mes_consoles(bytea, text);
CREATE FUNCTION app.mes_consoles(p_hash bytea, p_adresse text)
RETURNS TABLE (role text, territoire_id uuid, commune_id uuid, nom text, hote text, chemin text, controle boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH u AS (
    SELECT s.utilisateur_id FROM session s JOIN utilisateur ut ON ut.id = s.utilisateur_id AND ut.actif
     WHERE s.jeton_hash = p_hash AND s.hote = lower(p_adresse) AND s.revoquee_le IS NULL AND s.expire_le > now()
  ), ici AS (
    -- La commune de cette adresse (aucune sur la plateforme).
    SELECT dm.territoire_id, dm.commune_id, dm.hote, dm.chemin FROM domaine dm
     WHERE dm.hote || dm.chemin = lower(p_adresse) AND dm.commune_id IS NOT NULL
  ), reels AS (
    SELECT ra.role::text AS role, ra.territoire_id, ra.commune_id,
           CASE ra.role WHEN 'admin_commune' THEN c.nom WHEN 'admin_territoire' THEN t.nom END AS nom,
           d.hote, d.chemin, false AS controle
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
  ), controle AS (
    -- Super-admin sur l’adresse d’une commune : ses deux consoles, sauf rôle réel identique.
    SELECT v.role, i.territoire_id, CASE WHEN v.role = 'admin_commune' THEN i.commune_id END,
           CASE v.role WHEN 'admin_commune' THEN c.nom ELSE t.nom END, i.hote, i.chemin, true
      FROM ici i
      JOIN commune c ON c.id = i.commune_id
      JOIN territoire t ON t.id = i.territoire_id
      CROSS JOIN (VALUES ('admin_commune'), ('admin_territoire')) v(role)
     WHERE EXISTS (SELECT 1 FROM reels r WHERE r.role = 'super_admin')
       AND NOT EXISTS (SELECT 1 FROM reels r WHERE r.role = v.role AND r.territoire_id = i.territoire_id
                         AND (v.role = 'admin_territoire' OR r.commune_id = i.commune_id))
  )
  SELECT * FROM (SELECT * FROM reels UNION ALL SELECT * FROM controle) x
   ORDER BY CASE x.role WHEN 'admin_commune' THEN 1 WHEN 'admin_territoire' THEN 2 ELSE 3 END, x.nom
$$;

-- Passage de la plateforme vers la console d’une commune : un lien de
-- connexion ordinaire (consommé par POST /connexion/lien sur l’adresse de la
-- commune), créé sans e-mail parce que la session super-admin le prouve.
-- Rien sans session super-admin valide sur l’adresse de la plateforme.
CREATE FUNCTION app.passage_console(p_hash bytea, p_adresse text, p_commune uuid, p_jeton_hash bytea)
RETURNS TABLE (hote text, chemin text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u uuid; d record;
BEGIN
  SELECT s.utilisateur_id INTO u
    FROM session s JOIN utilisateur ut ON ut.id = s.utilisateur_id AND ut.actif
   WHERE s.jeton_hash = p_hash AND s.hote = lower(p_adresse) AND s.revoquee_le IS NULL AND s.expire_le > now()
     AND EXISTS (SELECT 1 FROM role_attribution ra WHERE ra.utilisateur_id = s.utilisateur_id AND ra.role = 'super_admin');
  IF u IS NULL THEN RETURN; END IF;
  SELECT dm.hote, dm.chemin INTO d
    FROM domaine dm JOIN commune cm ON cm.id = dm.commune_id AND cm.territoire_id = dm.territoire_id
   WHERE dm.commune_id = p_commune AND cm.statut IN ('active', 'en_arrivee')
   ORDER BY (dm.type = 'propre') DESC, dm.cree_le, dm.hote, dm.chemin LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO lien_connexion (jeton_hash, utilisateur_id, hote, expire_le)
  VALUES (p_jeton_hash, u, lower(d.hote || d.chemin), now() + interval '15 minutes');
  RETURN QUERY SELECT d.hote, d.chemin;
END $$;

REVOKE EXECUTE ON FUNCTION app.role_sur_adresse(uuid, uuid, uuid, boolean, text),
  app.session_admin(bytea, text, uuid, uuid, boolean, text), app.mes_consoles(bytea, text),
  app.passage_console(bytea, text, uuid, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.session_admin(bytea, text, uuid, uuid, boolean, text), app.mes_consoles(bytea, text),
  app.passage_console(bytea, text, uuid, bytea) TO tav_app;
