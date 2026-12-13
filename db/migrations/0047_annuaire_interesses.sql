-- =====================================================================
-- T31, seconde partie — « C’est mon entreprise / mon association » et
-- « Mon association n’y est pas » (décision 0068, révision du 13 décembre 2026).
--
-- SIRET et n° RNA sont publics : ils ne prouvent rien. La preuve est un code à
-- 6 chiffres envoyé à une adresse :
--   1. celle de la personne qui a déjà complété la fiche (adresse vérifiée) ;
--   2. sinon celle que la fiche porte déjà (lue sur le site de la commune) ;
--   3. sinon celle que la personne saisit.
-- Dans le 3ᵉ cas, la preuve est faible : d’où un retrait RÉVERSIBLE (un masque,
-- que la mairie lève en un clic), et chaque geste nommé dans le mail quotidien
-- de la mairie (annuaire_evenement). Rien n’attend sa validation.
-- annuaire_demande : comme lien_connexion (0036) — seule l’empreinte du code,
-- liée au jeton de la demande, 15 minutes, usage unique, 5 essais.
-- =====================================================================

-- Une association déclarée par elle-même : clé « rna:<n° RNA> », source « declaration ».
ALTER TABLE annuaire_fiche DROP CONSTRAINT annuaire_fiche_cle_check,
  DROP CONSTRAINT annuaire_fiche_source_check, DROP CONSTRAINT annuaire_fiche_check;
ALTER TABLE annuaire_fiche
  ADD CONSTRAINT annuaire_fiche_cle_check CHECK (cle ~ '^(siret:[0-9]{14}|nom:[a-z0-9 ]{1,200}|rna:W[0-9A-Z]{9})$'),
  ADD CONSTRAINT annuaire_fiche_source_check CHECK (source IN ('site_commune', 'sirene', 'declaration')),
  ADD CONSTRAINT annuaire_fiche_check CHECK ((genre = 'entreprise') = (source = 'sirene'));

ALTER TABLE annuaire_masque DROP CONSTRAINT annuaire_masque_cle_check;
ALTER TABLE annuaire_masque
  ADD CONSTRAINT annuaire_masque_cle_check CHECK (cle ~ '^(siret:[0-9]{14}|nom:[a-z0-9 ]{1,200}|rna:W[0-9A-Z]{9})$'),
  -- Retrait demandé par l’intéressé (et non posé par la mairie) : l’adresse
  -- qui l’a confirmé, lue par la mairie seule.
  ADD COLUMN par_email text CHECK (par_email ~ '^[^\s@,]{1,64}@[^\s@,]{1,253}\.[^\s@,]+$');

-- Ce que l’entreprise ou l’association a ajouté. Affiché par-dessus la fiche,
-- avec « Complété par… ». Survit aux lectures suivantes (même clé).
CREATE TABLE annuaire_complement (
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  genre         text NOT NULL CHECK (genre IN ('association', 'entreprise')),
  cle           text NOT NULL CHECK (cle ~ '^(siret:[0-9]{14}|nom:[a-z0-9 ]{1,200}|rna:W[0-9A-Z]{9})$'),
  description   text CHECK (length(description) <= 1000),
  telephone     text CHECK (length(telephone) <= 30),
  email         text CHECK (email ~ '^[^\s@,]{1,64}@[^\s@,]{1,253}\.[^\s@,]+$'),
  site          text CHECK (site ~ '^https://' AND length(site) <= 500),
  identifiant   text NOT NULL CHECK (identifiant ~ '^([0-9]{14}|W[0-9A-Z]{9})$'),
  par_email     text NOT NULL CHECK (par_email ~ '^[^\s@,]{1,64}@[^\s@,]{1,253}\.[^\s@,]+$'),
  le            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (commune_id, genre, cle),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TABLE annuaire_demande (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  genre         text NOT NULL CHECK (genre IN ('association', 'entreprise')),
  cle           text NOT NULL CHECK (cle ~ '^(siret:[0-9]{14}|nom:[a-z0-9 ]{1,200}|rna:W[0-9A-Z]{9})$'),
  action        text NOT NULL CHECK (action IN ('completer', 'retirer', 'declarer')),
  identifiant   text NOT NULL CHECK (identifiant ~ '^([0-9]{14}|W[0-9A-Z]{9})$'),
  donnees       jsonb NOT NULL DEFAULT '{}',
  destination   text NOT NULL CHECK (destination ~ '^[^\s@,]{1,64}@[^\s@,]{1,253}\.[^\s@,]+$'),
  demande_hash  bytea NOT NULL UNIQUE,
  code_hash     bytea NOT NULL,
  essais        smallint NOT NULL DEFAULT 0,
  expire_le     timestamptz NOT NULL,
  utilise_le    timestamptz,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
CREATE INDEX ON annuaire_demande (cree_le);

-- Journal des gestes des intéressés, pour le mail quotidien de la mairie.
CREATE TABLE annuaire_evenement (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  genre         text NOT NULL CHECK (genre IN ('association', 'entreprise')),
  cle           text NOT NULL,
  nom           text NOT NULL,
  action        text NOT NULL CHECK (action IN ('completer', 'retirer', 'declarer')),
  par_email     text NOT NULL,
  le            timestamptz NOT NULL DEFAULT now(),
  notifie_le    timestamptz,
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
CREATE INDEX ON annuaire_evenement (commune_id, le);

ALTER TABLE annuaire_complement ENABLE ROW LEVEL SECURITY;
ALTER TABLE annuaire_complement FORCE ROW LEVEL SECURITY;
ALTER TABLE annuaire_demande ENABLE ROW LEVEL SECURITY;
ALTER TABLE annuaire_demande FORCE ROW LEVEL SECURITY;
ALTER TABLE annuaire_evenement ENABLE ROW LEVEL SECURITY;
ALTER TABLE annuaire_evenement FORCE ROW LEVEL SECURITY;

-- Compléments et journal : lus par la console de la commune ; écrits par les
-- fonctions d’entrée (l’intéressé, après son code), la tâche et l’exploitation.
-- La mairie n’écrit ni l’un ni l’autre : elle masque.
CREATE POLICY admin_lire ON annuaire_complement FOR SELECT
  USING (app.role() IN ('admin_commune', 'admin_territoire', 'super_admin') AND app.peut_lire(territoire_id, commune_id));
CREATE POLICY systeme_gerer ON annuaire_complement FOR ALL
  USING (app.role() IN ('systeme', 'super_admin') AND app.peut_ecrire(territoire_id, commune_id))
  WITH CHECK (app.role() IN ('systeme', 'super_admin') AND app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY admin_lire ON annuaire_evenement FOR SELECT
  USING (app.role() IN ('admin_commune', 'admin_territoire', 'super_admin') AND app.peut_lire(territoire_id, commune_id));
CREATE POLICY systeme_gerer ON annuaire_evenement FOR ALL
  USING (app.role() IN ('systeme', 'super_admin') AND app.peut_ecrire(territoire_id, commune_id))
  WITH CHECK (app.role() IN ('systeme', 'super_admin') AND app.peut_ecrire(territoire_id, commune_id));
-- Demandes : personne ne les lit hors des fonctions d’entrée (empreintes des codes).
CREATE POLICY super_gerer ON annuaire_demande FOR ALL
  USING (app.role() = 'super_admin' AND app.peut_ecrire(territoire_id, commune_id))
  WITH CHECK (app.role() = 'super_admin' AND app.peut_ecrire(territoire_id, commune_id));
-- Le masque d’un retrait est posé par la fonction d’entrée.
DO $$ BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON annuaire_complement FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON annuaire_demande FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON annuaire_evenement FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree_ecrire ON annuaire_fiche FOR INSERT TO %I WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree_ecrire ON annuaire_masque FOR INSERT TO %I WITH CHECK (true)', current_user);
END $$;

-- L’annuaire de la commune de l’adresse, sans les fiches masquées, avec les
-- compléments des intéressés (« complete » : la fiche a été complétée).
DROP FUNCTION app.annuaire(text);
CREATE FUNCTION app.annuaire(p_genre text)
RETURNS TABLE (id uuid, cle text, nom text, activite text, description text, adresse text, telephone text, email text,
               site text, source text, source_url text, lu_le timestamptz, complete boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT f.id, f.cle, f.nom, f.activite, coalesce(k.description, f.description), f.adresse,
         coalesce(k.telephone, f.telephone), coalesce(k.email, f.email), coalesce(k.site, f.site),
         f.source, f.source_url, f.lu_le, k.cle IS NOT NULL
    FROM annuaire_fiche f
    LEFT JOIN annuaire_complement k ON k.commune_id = f.commune_id AND k.genre = f.genre AND k.cle = f.cle
   WHERE app.role() = 'public' AND f.commune_id = app.commune() AND f.territoire_id = app.territoire()
     AND f.genre = p_genre
     AND NOT EXISTS (SELECT 1 FROM annuaire_masque m WHERE m.commune_id = f.commune_id AND m.genre = f.genre AND m.cle = f.cle)
   ORDER BY f.activite NULLS LAST, f.nom
$$;

-- Masque une adresse e-mail pour l’afficher : « j…@exemple.fr ».
CREATE FUNCTION app.email_masque(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT left(split_part(p, '@', 1), 1) || '…@' || split_part(p, '@', 2)
$$;

-- Demande d’un intéressé, dans le contexte public de la commune de l’adresse.
-- Renvoie l’état (« limite », « introuvable », « existe », « envoyer ») et,
-- pour « envoyer », l’adresse où partira le code et sa forme masquée.
-- `connue` : le code part à une adresse que la fiche portait déjà.
CREATE FUNCTION app.annuaire_demander(p_genre text, p_cle text, p_action text, p_identifiant text, p_donnees jsonb,
                                      p_email_saisi text, p_ip text, p_demande_hash bytea, p_code text)
RETURNS TABLE (etat text, destination text, affichee text, connue boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  c uuid := app.commune();
  t uuid := app.territoire();
  fiche_email text;
  dest text;
  k_ip bytea := sha256(convert_to('annuaire-ip:' || coalesce(p_ip, ''), 'UTF8'));
  k_email bytea;
BEGIN
  IF app.role() <> 'public' OR c IS NULL THEN RAISE EXCEPTION 'contexte public d’une commune attendu'; END IF;
  IF p_code !~ '^[0-9]{6}$' THEN RAISE EXCEPTION 'code mal formé'; END IF;
  IF p_action = 'declarer' THEN
    IF p_genre <> 'association' OR p_cle <> 'rna:' || p_identifiant THEN RAISE EXCEPTION 'déclaration mal formée'; END IF;
    IF EXISTS (SELECT 1 FROM annuaire_fiche WHERE commune_id = c AND genre = p_genre AND cle = p_cle) THEN
      RETURN QUERY SELECT 'existe', NULL::text, NULL::text, false; RETURN;
    END IF;
  ELSE
    SELECT email INTO fiche_email FROM annuaire_fiche WHERE commune_id = c AND territoire_id = t AND genre = p_genre AND cle = p_cle;
    IF NOT FOUND OR (p_genre = 'entreprise' AND p_cle <> 'siret:' || p_identifiant) THEN
      RETURN QUERY SELECT 'introuvable', NULL::text, NULL::text, false; RETURN;
    END IF;
  END IF;
  -- L’adresse déjà vérifiée l’emporte, puis celle de la fiche, puis la saisie.
  SELECT k.par_email INTO dest FROM annuaire_complement k WHERE k.commune_id = c AND k.genre = p_genre AND k.cle = p_cle;
  dest := coalesce(dest, fiche_email, nullif(lower(btrim(p_email_saisi)), ''));
  IF dest IS NULL THEN RETURN QUERY SELECT 'email', NULL::text, NULL::text, false; RETURN; END IF;
  -- 5 demandes par heure et par adresse destinataire, 20 par adresse IP.
  k_email := sha256(convert_to('annuaire-email:' || dest, 'UTF8'));
  DELETE FROM limite_connexion WHERE le < now() - interval '1 hour';
  INSERT INTO limite_connexion (cle) VALUES (k_email), (k_ip);
  IF (SELECT count(*) FROM limite_connexion WHERE cle = k_email) > 5
     OR (SELECT count(*) FROM limite_connexion WHERE cle = k_ip) > 20 THEN
    RETURN QUERY SELECT 'limite', NULL::text, NULL::text, false; RETURN;
  END IF;
  DELETE FROM annuaire_demande WHERE cree_le < now() - interval '1 day';
  INSERT INTO annuaire_demande (territoire_id, commune_id, genre, cle, action, identifiant, donnees, destination,
                                demande_hash, code_hash, expire_le)
  VALUES (t, c, p_genre, p_cle, p_action, p_identifiant, coalesce(p_donnees, '{}'), dest,
          p_demande_hash, sha256(p_demande_hash || convert_to(p_code, 'UTF8')), now() + interval '15 minutes');
  RETURN QUERY SELECT 'envoyer', dest, app.email_masque(dest), dest IS DISTINCT FROM lower(btrim(p_email_saisi));
END $$;

-- Code saisi. Bon code ⇒ le geste est appliqué et journalisé ; mauvais code ⇒
-- un essai de plus, au 5ᵉ la demande tombe. Renvoie l’action appliquée, ou NULL.
CREATE FUNCTION app.annuaire_confirmer(p_demande_hash bytea, p_code text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  d record;
  nom_fiche text;
BEGIN
  IF app.role() <> 'public' THEN RAISE EXCEPTION 'contexte public attendu'; END IF;
  SELECT * INTO d FROM annuaire_demande
   WHERE demande_hash = p_demande_hash AND commune_id = app.commune()
     AND utilise_le IS NULL AND expire_le > now() AND essais < 5
   FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF p_code !~ '^[0-9]{6}$' OR sha256(p_demande_hash || convert_to(p_code, 'UTF8')) <> d.code_hash THEN
    UPDATE annuaire_demande SET essais = essais + 1 WHERE id = d.id;
    RETURN NULL;
  END IF;
  UPDATE annuaire_demande SET utilise_le = now() WHERE id = d.id;

  IF d.action = 'declarer' THEN
    INSERT INTO annuaire_fiche (territoire_id, commune_id, genre, cle, nom, activite, source)
    VALUES (d.territoire_id, d.commune_id, d.genre, d.cle, d.donnees->>'nom', nullif(d.donnees->>'activite', ''), 'declaration')
    ON CONFLICT (commune_id, genre, cle) DO NOTHING;
  END IF;
  SELECT nom INTO nom_fiche FROM annuaire_fiche WHERE commune_id = d.commune_id AND genre = d.genre AND cle = d.cle;
  IF nom_fiche IS NULL THEN RETURN NULL; END IF;  -- fiche retirée de la source entre-temps

  IF d.action IN ('completer', 'declarer') THEN
    INSERT INTO annuaire_complement (territoire_id, commune_id, genre, cle, description, telephone, email, site, identifiant, par_email)
    VALUES (d.territoire_id, d.commune_id, d.genre, d.cle, nullif(d.donnees->>'description', ''), nullif(d.donnees->>'telephone', ''),
            nullif(d.donnees->>'email', ''), nullif(d.donnees->>'site', ''), d.identifiant, d.destination)
    ON CONFLICT (commune_id, genre, cle) DO UPDATE SET description = EXCLUDED.description, telephone = EXCLUDED.telephone,
      email = EXCLUDED.email, site = EXCLUDED.site, identifiant = EXCLUDED.identifiant, par_email = EXCLUDED.par_email, le = now();
  ELSE
    INSERT INTO annuaire_masque (territoire_id, commune_id, genre, cle, nom, motif, par_email)
    VALUES (d.territoire_id, d.commune_id, d.genre, d.cle, nom_fiche, 'Retrait demandé par l’intéressé', d.destination)
    ON CONFLICT (commune_id, genre, cle) DO NOTHING;
  END IF;
  INSERT INTO annuaire_evenement (territoire_id, commune_id, genre, cle, nom, action, par_email)
  VALUES (d.territoire_id, d.commune_id, d.genre, d.cle, nom_fiche, d.action, d.destination);
  RETURN d.action;
END $$;

-- Communes dont un geste d’intéressé n’a pas encore été signalé à la mairie.
CREATE FUNCTION app.annuaire_communes_a_signaler()
RETURNS TABLE (territoire_id uuid, commune_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT territoire_id, commune_id FROM annuaire_evenement WHERE notifie_le IS NULL
$$;

REVOKE EXECUTE ON FUNCTION app.annuaire(text), app.annuaire_demander(text, text, text, text, jsonb, text, text, bytea, text),
  app.annuaire_confirmer(bytea, text), app.annuaire_communes_a_signaler(), app.email_masque(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.annuaire(text), app.annuaire_demander(text, text, text, text, jsonb, text, text, bytea, text),
  app.annuaire_confirmer(bytea, text), app.annuaire_communes_a_signaler() TO tav_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON annuaire_complement, annuaire_evenement, annuaire_demande TO tav_app;
