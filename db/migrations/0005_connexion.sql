-- =====================================================================
-- T07 — Connexion des admins par lien e-mail (décision 0006).
--
-- Une « adresse » est hôte + chemin de la commune (« app.beaugency.fr/ »,
-- « recette.exemple/rozieres-en-beauce/ ») : le lien et la session ne valent
-- que sur l’adresse où ils ont été demandés. Les colonnes lien_connexion.hote et
-- session.hote portent cette adresse.
--
-- Tout passe par des fonctions SECURITY DEFINER : tav_app n’a aucun accès
-- direct aux liens, aux sessions, ni au journal des demandes.
-- =====================================================================

-- Demandes de lien, pour la limitation de débit (par e-mail et par IP, hachés :
-- ni l’adresse ni l’IP ne sont conservées en clair). Purgées après une heure.
CREATE TABLE limite_connexion (
  cle  bytea NOT NULL,
  le   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON limite_connexion (cle, le);
CREATE INDEX ON limite_connexion (le);
REVOKE ALL ON limite_connexion FROM tav_app;
REVOKE INSERT ON lien_connexion FROM tav_app;

-- Les fonctions d’entrée lisent aussi les rôles (RLS forcée sur le propriétaire).
DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON role_attribution FOR SELECT TO %I USING (true)', current_user);
END $$;

-- Le rôle d’un utilisateur sur une adresse : admin de la commune, sinon du
-- territoire ; le super-admin seulement sur l’adresse de la plateforme.
CREATE FUNCTION app.role_sur_adresse(p_utilisateur uuid, p_territoire uuid, p_commune uuid, p_plateforme boolean)
RETURNS TABLE (role text, territoire_id uuid, commune_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT ra.role::text, ra.territoire_id, ra.commune_id
    FROM role_attribution ra JOIN utilisateur u ON u.id = ra.utilisateur_id AND u.actif
   WHERE ra.utilisateur_id = p_utilisateur
     AND CASE WHEN p_plateforme THEN ra.role = 'super_admin'
              ELSE (ra.role = 'admin_commune' AND ra.commune_id = p_commune AND ra.territoire_id = p_territoire)
                OR (ra.role = 'admin_territoire' AND ra.territoire_id = p_territoire) END
   ORDER BY CASE ra.role WHEN 'admin_commune' THEN 1 WHEN 'admin_territoire' THEN 2 ELSE 3 END
   LIMIT 1
$$;

-- Demande d’un lien. Renvoie 'limite' (trop de demandes), 'envoyer' (lien créé)
-- ou 'rien' (adresse inconnue, inactive ou sans rôle ici). L’appelant répond
-- À L’IDENTIQUE pour 'envoyer' et 'rien'.
CREATE FUNCTION app.demander_lien(p_email text, p_ip text, p_adresse text, p_territoire uuid, p_commune uuid,
                                  p_plateforme boolean, p_jeton_hash bytea, p_max_email int, p_max_ip int)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  k_email bytea := sha256(convert_to('email:' || lower(trim(p_email)), 'UTF8'));
  k_ip    bytea := sha256(convert_to('ip:' || coalesce(p_ip, ''), 'UTF8'));
  u uuid;
BEGIN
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
  INSERT INTO lien_connexion (jeton_hash, utilisateur_id, hote, expire_le)
  VALUES (p_jeton_hash, u, lower(p_adresse), now() + interval '15 minutes');
  RETURN 'envoyer';
END $$;

-- Session valide sur cette adresse ⇒ l’admin et son rôle ici ; prolonge la
-- session (30 jours glissants). Utilisateur désactivé ⇒ aucune session.
CREATE FUNCTION app.session_admin(p_hash bytea, p_adresse text, p_territoire uuid, p_commune uuid, p_plateforme boolean)
RETURNS TABLE (utilisateur_id uuid, role text, territoire_id uuid, commune_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u uuid;
BEGIN
  UPDATE session s SET expire_le = now() + interval '30 days'
   WHERE s.jeton_hash = p_hash AND s.hote = lower(p_adresse)
     AND s.revoquee_le IS NULL AND s.expire_le > now()
  RETURNING s.utilisateur_id INTO u;
  IF u IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT u, r.role, r.territoire_id, r.commune_id FROM app.role_sur_adresse(u, p_territoire, p_commune, p_plateforme) r;
END $$;

CREATE FUNCTION app.revoquer_session(p_hash bytea) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE session SET revoquee_le = now() WHERE jeton_hash = p_hash AND revoquee_le IS NULL
$$;

-- Un lien d’un utilisateur désactivé entre-temps n’ouvre rien.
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
  VALUES (p_session_hash, u, lower(p_hote), now() + interval '30 days');
  UPDATE utilisateur SET vu_le = now() WHERE id = u;
  RETURN u;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO tav_app;
-- Interne aux fonctions ci-dessus : tav_app ne sonde pas les rôles d’autrui.
REVOKE EXECUTE ON FUNCTION app.role_sur_adresse(uuid, uuid, uuid, boolean) FROM tav_app;
