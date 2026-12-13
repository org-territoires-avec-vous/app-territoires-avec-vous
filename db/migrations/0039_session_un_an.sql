-- Session des admins : un an glissant au lieu de 30 jours (porteur, 13 décembre
-- 2026). Les élus se connectent depuis leur propre téléphone ou ordinateur ;
-- redemander un code chaque mois les décourageait. Chaque passage repousse
-- l’échéance (app.session_admin) et le serveur renvoie le cookie avec la même
-- durée (lib/session.js) : sans ce renvoi, le cookie fixé à la connexion
-- tombait au bout du délai même si la base, elle, glissait.
-- Garde-fous inchangés : session par adresse, révocable (« Se déconnecter »,
-- utilisateur désactivé ⇒ plus aucun rôle), empreinte seule en base.

CREATE OR REPLACE FUNCTION app.session_admin(p_hash bytea, p_adresse text, p_territoire uuid, p_commune uuid, p_plateforme boolean,
                                  p_prefere text DEFAULT NULL)
RETURNS TABLE (utilisateur_id uuid, role text, territoire_id uuid, commune_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u uuid;
BEGIN
  UPDATE session s SET expire_le = now() + interval '365 days'
   WHERE s.jeton_hash = p_hash AND s.hote = lower(p_adresse)
     AND s.revoquee_le IS NULL AND s.expire_le > now()
  RETURNING s.utilisateur_id INTO u;
  IF u IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT u, r.role, r.territoire_id, r.commune_id
    FROM app.role_sur_adresse(u, p_territoire, p_commune, p_plateforme, p_prefere) r;
END $$;

CREATE OR REPLACE FUNCTION app.consommer_code(p_demande_hash bytea, p_code text, p_hote text, p_session_hash bytea)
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
  VALUES (p_session_hash, l.utilisateur_id, lower(p_hote), now() + interval '365 days');
  UPDATE utilisateur SET vu_le = now() WHERE id = l.utilisateur_id;
  RETURN l.utilisateur_id;
END $$;

CREATE OR REPLACE FUNCTION app.consommer_lien(p_hash bytea, p_hote text, p_session_hash bytea)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u uuid;
BEGIN
  UPDATE lien_connexion l SET utilise_le = now()
    FROM utilisateur ut
   WHERE l.jeton_hash = p_hash AND l.hote = lower(p_hote)
     AND l.utilise_le IS NULL AND l.expire_le > now()
     AND ut.id = l.utilisateur_id AND ut.actif
  RETURNING l.utilisateur_id INTO u;
  IF u IS NULL THEN RETURN NULL; END IF;
  INSERT INTO session (jeton_hash, utilisateur_id, hote, expire_le)
  VALUES (p_session_hash, u, lower(p_hote), now() + interval '365 days');
  UPDATE utilisateur SET vu_le = now() WHERE id = u;
  RETURN u;
END $$;
