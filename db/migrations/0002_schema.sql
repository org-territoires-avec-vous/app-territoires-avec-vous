-- =====================================================================
-- T03 — Schéma, politiques RLS, fonctions d’entrée et droits.
-- Mise en œuvre de docs/schema.sql, avec les écarts de la décision 0018 :
--   • toute FK vers une donnée communale est composite (…, commune_id) ;
--   • toute table qui porte territoire_id ET commune_id référence
--     commune (id, territoire_id) : une ligne ne peut pas se dire de A et de T2 ;
--   • les fonctions SECURITY DEFINER lisent sous une politique réservée au
--     propriétaire (la RLS forcée s’applique aussi à lui) ;
--   • journal_admin et anomalie : ajout limité au périmètre du contexte ;
--   • domaine : une commune peut avoir plusieurs adresses (décision 0015).
-- Exécutée par le rôle propriétaire ; le rôle tav_app doit exister.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Contexte de sécurité
-- ---------------------------------------------------------------------
CREATE FUNCTION app.territoire() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.territoire_id', true), '')::uuid $$;

CREATE FUNCTION app.commune() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.commune_id', true), '')::uuid $$;

CREATE FUNCTION app.utilisateur() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.utilisateur_id', true), '')::uuid $$;

-- public | admin_commune | admin_territoire | super_admin | systeme | aucun
CREATE FUNCTION app.role() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT COALESCE(NULLIF(current_setting('app.role', true), ''), 'aucun') $$;

CREATE FUNCTION app.peut_lire(t uuid, c uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE app.role()
    WHEN 'super_admin'      THEN true
    WHEN 'admin_territoire' THEN t = app.territoire()
    WHEN 'systeme'          THEN t = app.territoire() AND (app.commune() IS NULL OR c IS NOT DISTINCT FROM app.commune() OR c IS NULL)
    WHEN 'admin_commune'    THEN t = app.territoire() AND c = app.commune()
    ELSE false END
$$;

CREATE FUNCTION app.peut_ecrire(t uuid, c uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE app.role()
    WHEN 'super_admin'      THEN true
    WHEN 'admin_territoire' THEN t = app.territoire() AND (c IS NULL OR c = app.commune())
    WHEN 'systeme'          THEN t = app.territoire() AND (c IS NULL OR c = app.commune())
    WHEN 'admin_commune'    THEN t = app.territoire() AND c = app.commune()
    ELSE false END
$$;

CREATE FUNCTION app.public_voit(t uuid, c uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT app.role() = 'public' AND t = app.territoire()
     AND (c = app.commune() OR c IS NULL)
$$;

-- ---------------------------------------------------------------------
-- 2. Référentiels de la plateforme
-- ---------------------------------------------------------------------
CREATE TABLE territoire (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  siren       char(9) NOT NULL UNIQUE CHECK (siren ~ '^[0-9]{9}$'),
  nom         text NOT NULL,
  logo_media  uuid,                                -- FK posée après media
  fictif      boolean NOT NULL DEFAULT false,
  cree_le     timestamptz NOT NULL DEFAULT now()
);

CREATE TYPE statut_commune AS ENUM ('importee', 'en_arrivee', 'active', 'suspendue');

CREATE TABLE commune (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  code_insee    char(5) NOT NULL UNIQUE,
  nom           text NOT NULL,
  slug          text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]+$'),
  statut        statut_commune NOT NULL DEFAULT 'importee',
  fictive       boolean NOT NULL DEFAULT false,
  codes_postaux text[] NOT NULL DEFAULT '{}',
  population    integer,
  latitude      numeric(9,6),
  longitude     numeric(9,6),
  departement   char(3),
  sync_le       timestamptz,
  active_le     timestamptz,
  UNIQUE (id, territoire_id)                       -- cible des FK composites
);
CREATE INDEX ON commune (territoire_id);

CREATE TABLE domaine (
  hote          text NOT NULL CHECK (hote = lower(hote)),
  chemin        text NOT NULL DEFAULT '/' CHECK (chemin ~ '^/([a-z0-9-]+/)?$'),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid,
  type          text NOT NULL CHECK (type IN ('plateforme', 'propre', 'provisoire')),
  cree_le       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (hote, chemin),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
-- Plusieurs adresses par commune (provisoire et propre pendant la bascule,
-- décision 0015) : pas d’unicité sur commune_id, contrairement à schema.sql.
CREATE INDEX ON domaine (commune_id);

CREATE TABLE palette_couleur (
  code        text PRIMARY KEY,
  libelle     text NOT NULL,
  jetons      jsonb NOT NULL
);

CREATE TABLE module (
  code        text PRIMARY KEY,
  libelle     text NOT NULL,
  phase       smallint NOT NULL DEFAULT 1,
  par_defaut  boolean NOT NULL DEFAULT false
);

-- ---------------------------------------------------------------------
-- 3. Comptes, rôles, connexion (décision 0006)
-- ---------------------------------------------------------------------
CREATE TABLE utilisateur (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email     text NOT NULL UNIQUE CHECK (email = lower(email)),
  nom       text NOT NULL,
  actif     boolean NOT NULL DEFAULT true,
  cree_le   timestamptz NOT NULL DEFAULT now(),
  vu_le     timestamptz
);

CREATE TYPE role_admin AS ENUM ('admin_commune', 'admin_territoire', 'super_admin');

CREATE TABLE role_attribution (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  utilisateur_id uuid NOT NULL REFERENCES utilisateur ON DELETE CASCADE,
  role           role_admin NOT NULL,
  territoire_id  uuid REFERENCES territoire,
  commune_id     uuid,
  invite_par     uuid REFERENCES utilisateur,
  cree_le        timestamptz NOT NULL DEFAULT now(),
  CHECK ( (role = 'super_admin'      AND territoire_id IS NULL     AND commune_id IS NULL)
       OR (role = 'admin_territoire' AND territoire_id IS NOT NULL AND commune_id IS NULL)
       OR (role = 'admin_commune'    AND territoire_id IS NOT NULL AND commune_id IS NOT NULL) ),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
CREATE UNIQUE INDEX ON role_attribution (utilisateur_id, role, territoire_id, commune_id) NULLS NOT DISTINCT;

CREATE TABLE lien_connexion (
  jeton_hash     bytea PRIMARY KEY,
  utilisateur_id uuid NOT NULL REFERENCES utilisateur ON DELETE CASCADE,
  hote           text NOT NULL,
  expire_le      timestamptz NOT NULL,
  utilise_le     timestamptz
);

CREATE TABLE session (
  jeton_hash     bytea PRIMARY KEY,
  utilisateur_id uuid NOT NULL REFERENCES utilisateur ON DELETE CASCADE,
  hote           text NOT NULL,
  cree_le        timestamptz NOT NULL DEFAULT now(),
  expire_le      timestamptz NOT NULL,
  revoquee_le    timestamptz
);

CREATE TABLE journal_admin (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  territoire_id  uuid REFERENCES territoire,
  commune_id     uuid,
  utilisateur_id uuid NOT NULL,
  role           text NOT NULL,
  action         text NOT NULL,
  intervention   boolean NOT NULL DEFAULT false,
  cible          text,
  detail         jsonb,
  le             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

-- ---------------------------------------------------------------------
-- 5. Fichiers (avant la configuration, qui y renvoie)
-- ---------------------------------------------------------------------
CREATE TABLE media (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid,
  cle_objet     text NOT NULL UNIQUE,
  type_mime     text NOT NULL,
  taille_octets integer NOT NULL CHECK (taille_octets > 0),
  prive         boolean NOT NULL DEFAULT false,
  texte_alt     text,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, commune_id),
  UNIQUE (id, territoire_id),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

-- Logo du territoire : un média du territoire, pas d’un autre.
ALTER TABLE territoire ADD FOREIGN KEY (logo_media, id) REFERENCES media (id, territoire_id);

-- ---------------------------------------------------------------------
-- 4. Configuration de la commune (BT-04)
-- ---------------------------------------------------------------------
CREATE TABLE commune_identite (
  commune_id    uuid PRIMARY KEY,
  territoire_id uuid NOT NULL REFERENCES territoire,
  nom_app       text NOT NULL,
  nom_court     text NOT NULL CHECK (char_length(nom_court) <= 12),
  logo_media    uuid,
  photo_media   uuid,
  palette       text NOT NULL REFERENCES palette_couleur,
  personnage_media uuid,
  maj_le        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id),
  FOREIGN KEY (logo_media, commune_id) REFERENCES media (id, commune_id),
  FOREIGN KEY (photo_media, commune_id) REFERENCES media (id, commune_id),
  FOREIGN KEY (personnage_media, commune_id) REFERENCES media (id, commune_id)
);

CREATE TABLE commune_fiche (
  commune_id    uuid PRIMARY KEY,
  territoire_id uuid NOT NULL REFERENCES territoire,
  adresse_mairie text,
  telephone     text,
  email         text,
  horaires      jsonb NOT NULL DEFAULT '[]',
  elus          jsonb NOT NULL DEFAULT '[]',
  services      jsonb NOT NULL DEFAULT '[]',
  salles        jsonb NOT NULL DEFAULT '[]',
  sans_plu      boolean NOT NULL DEFAULT false,
  plu_lien      text,
  urbanisme_contact text,
  verifiee_le   timestamptz,
  maj_le        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TABLE commune_module (
  commune_id    uuid NOT NULL,
  territoire_id uuid NOT NULL REFERENCES territoire,
  module        text NOT NULL REFERENCES module,
  actif         boolean NOT NULL DEFAULT true,
  ordre         smallint NOT NULL,
  PRIMARY KEY (commune_id, module),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TABLE tuile (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  module        text REFERENCES module,
  libelle       text,
  icone         text,
  url           text CHECK (url IS NULL OR url ~ '^https://'),
  phrase_mel    text,
  zone          text NOT NULL CHECK (zone IN ('accueil', 'plus')),
  ordre         smallint NOT NULL,
  visible       boolean NOT NULL DEFAULT true,
  CHECK (module IS NOT NULL OR (libelle IS NOT NULL AND url IS NOT NULL)),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

-- ---------------------------------------------------------------------
-- 6. Publications (BF-10, BF-06, décision 0012)
-- ---------------------------------------------------------------------
CREATE TYPE canal AS ENUM ('commune', 'territoire');
CREATE TYPE type_publication AS ENUM ('actualite', 'evenement');

CREATE TABLE publication (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid,
  canal         canal NOT NULL,
  type          type_publication NOT NULL,
  titre         text NOT NULL,
  corps         text NOT NULL,
  debut         timestamptz,
  fin           timestamptz,
  lieu          text,
  photos        uuid[] NOT NULL DEFAULT '{}',
  source_ical   text,
  statut        text NOT NULL DEFAULT 'brouillon' CHECK (statut IN ('brouillon', 'programmee', 'publiee', 'archivee')),
  publie_le     timestamptz,
  notifier      boolean NOT NULL DEFAULT false,
  auteur_id     uuid REFERENCES utilisateur,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  CHECK ((canal = 'commune' AND commune_id IS NOT NULL) OR (canal = 'territoire' AND commune_id IS NULL)),
  UNIQUE (id, territoire_id),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
CREATE INDEX ON publication (commune_id, statut, publie_le DESC);
CREATE INDEX ON publication (territoire_id, canal, statut, publie_le DESC);

-- Cibles et relais d’une publication du territoire : la commune visée et la
-- publication appartiennent au même territoire (deux FK composites).
CREATE TABLE publication_cible (
  publication_id uuid NOT NULL,
  territoire_id  uuid NOT NULL,
  commune_id     uuid NOT NULL,
  PRIMARY KEY (publication_id, commune_id),
  FOREIGN KEY (publication_id, territoire_id) REFERENCES publication (id, territoire_id) ON DELETE CASCADE,
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TABLE publication_relai (
  publication_id uuid NOT NULL,
  territoire_id  uuid NOT NULL,
  commune_id     uuid NOT NULL,
  relaye_le      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publication_id, commune_id),
  FOREIGN KEY (publication_id, territoire_id) REFERENCES publication (id, territoire_id) ON DELETE CASCADE,
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TABLE commune_preference (
  commune_id    uuid PRIMARY KEY,
  territoire_id uuid NOT NULL,
  bandeau_territoire boolean NOT NULL DEFAULT true,
  rayon_evenements_km smallint NOT NULL DEFAULT 20,
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

-- ---------------------------------------------------------------------
-- 7. Notifications push
-- ---------------------------------------------------------------------
CREATE TABLE push_abonnement (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  endpoint      text NOT NULL UNIQUE,
  cle_p256dh    text NOT NULL,
  cle_auth      text NOT NULL,
  ma_commune    boolean NOT NULL DEFAULT true,
  mon_territoire boolean NOT NULL DEFAULT true,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  echec_le      timestamptz,
  UNIQUE (id, commune_id),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

-- ---------------------------------------------------------------------
-- 8. Signalements (décision 0014)
-- ---------------------------------------------------------------------
CREATE TABLE signalement_categorie (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  libelle       text NOT NULL,
  destinataires text[] NOT NULL DEFAULT '{}',
  ordre         smallint NOT NULL,
  actif         boolean NOT NULL DEFAULT true,
  UNIQUE (id, commune_id),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TYPE statut_signalement AS ENUM ('recu', 'en_cours', 'resolu', 'rejete');

CREATE TABLE signalement (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  categorie_id  uuid NOT NULL,
  description   text NOT NULL CHECK (char_length(description) <= 2000),
  photo_media   uuid,
  latitude      numeric(9,6),
  longitude     numeric(9,6),
  contact       text,
  statut        statut_signalement NOT NULL DEFAULT 'recu',
  suivi_jeton_hash bytea UNIQUE,
  push_abonnement uuid,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  clos_le       timestamptz,
  UNIQUE (id, commune_id),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id),
  FOREIGN KEY (categorie_id, commune_id) REFERENCES signalement_categorie (id, commune_id),
  FOREIGN KEY (photo_media, commune_id) REFERENCES media (id, commune_id),
  -- La suppression d’un abonnement ne vide que la colonne de l’abonnement.
  FOREIGN KEY (push_abonnement, commune_id) REFERENCES push_abonnement (id, commune_id) ON DELETE SET NULL (push_abonnement)
);
CREATE INDEX ON signalement (commune_id, statut, cree_le);

CREATE TABLE signalement_evenement (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  signalement_id uuid NOT NULL,
  territoire_id  uuid NOT NULL,
  commune_id     uuid NOT NULL,
  statut         statut_signalement,
  reponse        text,
  note_interne   text,
  auteur_id      uuid REFERENCES utilisateur,
  le             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (signalement_id, commune_id) REFERENCES signalement (id, commune_id) ON DELETE CASCADE,
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

-- ---------------------------------------------------------------------
-- 9. MEL (décision 0008)
-- ---------------------------------------------------------------------
CREATE TABLE faq_entree (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid REFERENCES territoire,
  commune_id    uuid,
  question      text NOT NULL,
  motif         text,
  reponse       text NOT NULL,
  priorite      smallint NOT NULL DEFAULT 100,
  source        text NOT NULL CHECK (source IN ('reprise_mat', 'arrivee', 'correction', 'saisie')),
  active        boolean NOT NULL DEFAULT true,
  maj_le        timestamptz NOT NULL DEFAULT now(),
  CHECK (commune_id IS NULL OR territoire_id IS NOT NULL),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TABLE mel_arbre (
  commune_id    uuid PRIMARY KEY,
  territoire_id uuid NOT NULL,
  arbre         jsonb NOT NULL,
  maj_le        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TABLE mel_question (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL,
  commune_id    uuid NOT NULL,
  question      text NOT NULL,
  reponse       text,
  origine       text NOT NULL CHECK (origine IN ('faq', 'arbre', 'cache', 'ia', 'aucune')),
  a_verifier    boolean NOT NULL DEFAULT false,
  traitee       text CHECK (traitee IN ('validee', 'corrigee', 'supprimee')),
  -- FAQ de la commune, du territoire ou de la plateforme : composite impossible
  -- (commune_id NULL pour les deux dernières) ; exception déclarée (décision 0018).
  faq_id        uuid REFERENCES faq_entree,
  jetons_entree integer,
  jetons_sortie integer,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
CREATE INDEX ON mel_question (commune_id, cree_le);

-- ---------------------------------------------------------------------
-- 10. Données du territoire : déchetteries (BF-07), PLU (BF-33)
-- ---------------------------------------------------------------------
CREATE TABLE dechetterie (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  nom           text NOT NULL,
  adresse       text NOT NULL,
  latitude      numeric(9,6) NOT NULL,
  longitude     numeric(9,6) NOT NULL,
  horaires_ete  jsonb NOT NULL,
  horaires_hiver jsonb NOT NULL,
  bascule_ete   char(5) NOT NULL,
  bascule_hiver char(5) NOT NULL,
  dechets_acceptes text[] NOT NULL DEFAULT '{}',
  actif         boolean NOT NULL DEFAULT true,
  UNIQUE (id, territoire_id)
);

CREATE TABLE dechetterie_fermeture (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dechetterie_id uuid NOT NULL,
  territoire_id  uuid NOT NULL REFERENCES territoire,
  du             date NOT NULL,
  au             date NOT NULL CHECK (au >= du),
  motif          text NOT NULL,
  FOREIGN KEY (dechetterie_id, territoire_id) REFERENCES dechetterie (id, territoire_id) ON DELETE CASCADE
);

CREATE TABLE plu_regle (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL,
  commune_id    uuid NOT NULL,
  zone          text NOT NULL,
  regles        jsonb NOT NULL,
  document_url  text NOT NULL,
  approuve_le   date NOT NULL,
  UNIQUE (commune_id, zone, approuve_le),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

-- ---------------------------------------------------------------------
-- 11. Statistiques, supervision, anomalies
-- ---------------------------------------------------------------------
CREATE TABLE statistique_jour (
  territoire_id uuid NOT NULL,
  commune_id    uuid NOT NULL,
  jour          date NOT NULL,
  cle           text NOT NULL,
  valeur        integer NOT NULL DEFAULT 0,
  PRIMARY KEY (commune_id, jour, cle),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TABLE anomalie (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid REFERENCES territoire,
  commune_id    uuid,
  auteur_id     uuid NOT NULL REFERENCES utilisateur,
  type          text NOT NULL CHECK (type IN ('bug', 'amelioration')),
  page          text NOT NULL,
  description   text NOT NULL,
  -- Capture : un média privé de la plateforme, du territoire ou de la commune ;
  -- lu par le seul super-admin. Exception déclarée (décision 0018).
  capture_media uuid REFERENCES media,
  statut        text NOT NULL DEFAULT 'ouverte',
  cree_le       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

CREATE TABLE tache_execution (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tache      text NOT NULL,
  debut      timestamptz NOT NULL DEFAULT now(),
  fin        timestamptz,
  succes     boolean,
  detail     jsonb
);

CREATE TABLE referentiel_cache (
  source     text NOT NULL,
  cle        text NOT NULL,
  donnees    jsonb NOT NULL,
  lu_le      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, cle)
);

-- =====================================================================
-- 12. Row-level security
-- =====================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'territoire','commune','domaine','role_attribution','journal_admin',
    'commune_identite','commune_fiche','commune_module','tuile','media',
    'publication','publication_cible','publication_relai','commune_preference',
    'push_abonnement','signalement_categorie','signalement','signalement_evenement',
    'faq_entree','mel_arbre','mel_question','dechetterie','dechetterie_fermeture',
    'plu_regle','statistique_jour','anomalie']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'commune_identite','commune_fiche','commune_module','tuile','media',
    'commune_preference','signalement_categorie','signalement',
    'signalement_evenement','mel_arbre','mel_question','plu_regle',
    'statistique_jour','publication_relai','publication_cible']
  LOOP
    EXECUTE format($p$CREATE POLICY admin_lire   ON %I FOR SELECT USING (app.peut_lire(territoire_id, commune_id))$p$, t);
    EXECUTE format($p$CREATE POLICY admin_ecrire ON %I FOR ALL    USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id))$p$, t);
  END LOOP;
END $$;

-- plu_regle : seul le super-admin écrit (décision 0013)
DROP POLICY admin_ecrire ON plu_regle;
CREATE POLICY super_ecrire ON plu_regle FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

-- Lectures publiques (habitant)
CREATE POLICY public_lire ON commune_identite   FOR SELECT USING (app.public_voit(territoire_id, commune_id));
CREATE POLICY public_lire ON commune_fiche      FOR SELECT USING (app.public_voit(territoire_id, commune_id));
CREATE POLICY public_lire ON commune_module     FOR SELECT USING (app.public_voit(territoire_id, commune_id));
CREATE POLICY public_lire ON tuile              FOR SELECT USING (app.public_voit(territoire_id, commune_id) AND visible);
CREATE POLICY public_lire ON commune_preference FOR SELECT USING (app.public_voit(territoire_id, commune_id));
CREATE POLICY public_lire ON media              FOR SELECT USING (app.public_voit(territoire_id, commune_id) AND NOT prive);
CREATE POLICY public_lire ON signalement_categorie FOR SELECT USING (app.public_voit(territoire_id, commune_id) AND actif);
CREATE POLICY public_lire ON mel_arbre          FOR SELECT USING (app.public_voit(territoire_id, commune_id));
CREATE POLICY public_lire ON plu_regle          FOR SELECT USING (app.public_voit(territoire_id, commune_id));
CREATE POLICY public_lire ON publication_relai  FOR SELECT USING (app.public_voit(territoire_id, commune_id));
CREATE POLICY public_lire ON publication_cible  FOR SELECT USING (app.public_voit(territoire_id, commune_id));

-- Écritures publiques : uniquement dans la commune du domaine
CREATE POLICY public_creer ON signalement  FOR INSERT WITH CHECK (app.role() = 'public' AND territoire_id = app.territoire() AND commune_id = app.commune());
CREATE POLICY public_creer ON media        FOR INSERT WITH CHECK (app.role() = 'public' AND territoire_id = app.territoire() AND commune_id = app.commune() AND prive);
CREATE POLICY public_creer ON mel_question FOR INSERT WITH CHECK (app.role() = 'public' AND territoire_id = app.territoire() AND commune_id = app.commune());

-- Abonnements push : l’habitant crée ; seules les tâches lisent
CREATE POLICY public_creer ON push_abonnement FOR INSERT
  WITH CHECK (app.role() = 'public' AND territoire_id = app.territoire() AND commune_id = app.commune());
CREATE POLICY systeme_gerer ON push_abonnement FOR ALL
  USING (app.role() IN ('systeme', 'super_admin') AND app.peut_lire(territoire_id, commune_id))
  WITH CHECK (app.role() IN ('systeme', 'super_admin') AND app.peut_lire(territoire_id, commune_id));

-- Publications (canal commune / territoire, décision 0012)
CREATE POLICY lire_admin ON publication FOR SELECT USING (
  app.peut_lire(territoire_id, commune_id)
  OR (app.role() = 'admin_commune' AND canal = 'territoire' AND territoire_id = app.territoire())
);
CREATE POLICY ecrire_commune ON publication FOR ALL
  USING (canal = 'commune' AND app.role() IN ('admin_commune', 'admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, commune_id))
  WITH CHECK (canal = 'commune' AND app.role() IN ('admin_commune', 'admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY ecrire_territoire ON publication FOR ALL
  USING (canal = 'territoire' AND app.role() IN ('admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (canal = 'territoire' AND app.role() IN ('admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, NULL));
CREATE POLICY public_lire ON publication FOR SELECT USING (
  app.role() = 'public' AND statut = 'publiee' AND territoire_id = app.territoire()
  AND ( commune_id = app.commune()
     OR (canal = 'territoire' AND (
           NOT EXISTS (SELECT 1 FROM publication_cible pc WHERE pc.publication_id = publication.id)
           OR EXISTS (SELECT 1 FROM publication_cible pc WHERE pc.publication_id = publication.id AND pc.commune_id = app.commune())))) );

-- FAQ : plateforme (NULL, NULL) lisible par tous ; écrite par le super-admin
CREATE POLICY lire ON faq_entree FOR SELECT USING (
  (territoire_id IS NULL AND app.role() <> 'aucun')
  OR app.public_voit(territoire_id, commune_id)
  OR app.peut_lire(territoire_id, commune_id));
CREATE POLICY ecrire ON faq_entree FOR ALL
  USING ((territoire_id IS NULL AND app.role() = 'super_admin') OR (territoire_id IS NOT NULL AND app.peut_ecrire(territoire_id, commune_id)))
  WITH CHECK ((territoire_id IS NULL AND app.role() = 'super_admin') OR (territoire_id IS NOT NULL AND app.peut_ecrire(territoire_id, commune_id)));

-- Déchetteries : données du territoire
CREATE POLICY lire ON dechetterie FOR SELECT USING (territoire_id = app.territoire() OR app.role() = 'super_admin');
CREATE POLICY ecrire ON dechetterie FOR ALL
  USING (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL));
CREATE POLICY lire ON dechetterie_fermeture FOR SELECT USING (territoire_id = app.territoire() OR app.role() = 'super_admin');
CREATE POLICY ecrire ON dechetterie_fermeture FOR ALL
  USING (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL));

-- Territoire, communes, domaines
CREATE POLICY lire ON territoire FOR SELECT USING (id = app.territoire() OR app.role() = 'super_admin');
CREATE POLICY ecrire ON territoire FOR ALL USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
CREATE POLICY lire ON commune FOR SELECT USING (territoire_id = app.territoire() OR app.role() = 'super_admin');
CREATE POLICY ecrire ON commune FOR UPDATE
  USING (app.role() IN ('admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() IN ('admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, NULL));
CREATE POLICY creer ON commune FOR INSERT WITH CHECK (app.role() IN ('super_admin', 'systeme') AND app.peut_ecrire(territoire_id, NULL));
CREATE POLICY lire ON domaine FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY ecrire ON domaine FOR ALL
  USING (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL));

-- Rôles : l’admin du territoire invite les admins de ses communes
CREATE POLICY lire ON role_attribution FOR SELECT USING (
  app.role() = 'super_admin' OR utilisateur_id = app.utilisateur()
  OR (role <> 'super_admin' AND app.peut_lire(territoire_id, commune_id)));
CREATE POLICY ecrire ON role_attribution FOR ALL
  USING (app.role() = 'super_admin' OR (app.role() = 'admin_territoire' AND role = 'admin_commune' AND territoire_id = app.territoire()))
  WITH CHECK (app.role() = 'super_admin' OR (app.role() = 'admin_territoire' AND role = 'admin_commune' AND territoire_id = app.territoire()));

-- Journal : ajout seul, par l’auteur, dans son périmètre (écart à schema.sql,
-- qui ne bornait pas le périmètre : un admin de A pouvait écrire au nom de B).
CREATE POLICY ajouter ON journal_admin FOR INSERT WITH CHECK (
  app.role() NOT IN ('aucun', 'public') AND utilisateur_id = app.utilisateur()
  AND (app.role() = 'super_admin' OR app.peut_lire(territoire_id, commune_id)));
CREATE POLICY lire ON journal_admin FOR SELECT USING (
  app.role() = 'super_admin' OR (app.role() = 'admin_territoire' AND territoire_id = app.territoire())
  OR (app.role() = 'admin_commune' AND territoire_id = app.territoire() AND commune_id = app.commune()));

-- Anomalies : l’auteur crée dans son contexte ; le super-admin traite
CREATE POLICY creer ON anomalie FOR INSERT WITH CHECK (
  app.role() NOT IN ('aucun', 'public') AND auteur_id = app.utilisateur()
  AND territoire_id IS NOT DISTINCT FROM app.territoire()
  AND commune_id IS NOT DISTINCT FROM app.commune());
CREATE POLICY super ON anomalie FOR ALL USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

-- Lecture réservée au propriétaire, pour les seules fonctions SECURITY DEFINER
-- ci-dessous : la RLS FORCÉE s’applique aussi au propriétaire, qui sans cela ne
-- lirait rien hors contexte (et resoudre_domaine renverrait toujours « inconnu »).
-- tav_app n’est pas concerné : la politique ne vise que le rôle propriétaire.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['domaine', 'commune', 'signalement', 'signalement_evenement'] LOOP
    EXECUTE format('CREATE POLICY fonctions_entree ON %I FOR SELECT TO %I USING (true)', t, current_user);
  END LOOP;
END $$;

-- =====================================================================
-- 13. Fonctions d’entrée SECURITY DEFINER (avant tout contexte)
-- =====================================================================
CREATE FUNCTION app.resoudre_domaine(p_hote text, p_chemin text)
RETURNS TABLE (territoire_id uuid, commune_id uuid, statut statut_commune, chemin text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.territoire_id, d.commune_id, c.statut, d.chemin
  FROM domaine d LEFT JOIN commune c ON c.id = d.commune_id
  WHERE d.hote = lower(p_hote) AND left(p_chemin, length(d.chemin)) = d.chemin
  ORDER BY length(d.chemin) DESC
  LIMIT 1
$$;

CREATE FUNCTION app.consommer_lien(p_hash bytea, p_hote text, p_session_hash bytea)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE u uuid;
BEGIN
  UPDATE lien_connexion SET utilise_le = now()
   WHERE jeton_hash = p_hash AND hote = lower(p_hote)
     AND utilise_le IS NULL AND expire_le > now()
  RETURNING utilisateur_id INTO u;
  IF u IS NULL THEN RETURN NULL; END IF;
  INSERT INTO session (jeton_hash, utilisateur_id, hote, expire_le)
  VALUES (p_session_hash, u, lower(p_hote), now() + interval '30 days');
  UPDATE utilisateur SET vu_le = now() WHERE id = u AND actif;
  RETURN u;
END $$;

CREATE FUNCTION app.suivi_signalement(p_hash bytea)
RETURNS TABLE (statut statut_signalement, reponses text[], cree_le timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.statut,
         ARRAY(SELECT e.reponse FROM signalement_evenement e
               WHERE e.signalement_id = s.id AND e.reponse IS NOT NULL ORDER BY e.le),
         s.cree_le
  FROM signalement s
  WHERE s.suivi_jeton_hash = p_hash
    AND s.commune_id = app.commune()
$$;

-- =====================================================================
-- 14. Droits
-- =====================================================================
REVOKE ALL ON SCHEMA app FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO tav_app;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO tav_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tav_app;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO tav_app;
-- Liens et sessions : seulement par les fonctions d’entrée (et l’émission d’un lien).
REVOKE ALL ON lien_connexion, session FROM tav_app;
GRANT INSERT ON lien_connexion TO tav_app;
-- Journal : ajout seul.
REVOKE UPDATE, DELETE ON journal_admin FROM tav_app;
