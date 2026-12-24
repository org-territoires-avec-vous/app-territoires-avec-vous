-- =====================================================================
-- Territoire Avec Vous — schéma PostgreSQL (document de conception)
-- ⚠️ Référence exécutable : db/migrations/ (0002_schema.sql, T03). Écarts : décision 0018.
-- PostgreSQL ≥ 15 standard, sans extension. Voir docs/decisions/0003.
--
-- Principes :
--   • Plateforme → Territoire (SIREN) → Commune (INSEE).
--   • Chaque ligne métier porte territoire_id, et commune_id sauf donnée
--     du territoire (commune_id NULL).
--   • RLS FORCÉE partout ; le rôle tav_app ne contourne jamais.
--   • Contexte posé par transaction : set_config('app.…', …, true).
--     Contexte absent ⇒ aucune ligne.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Rôles (créés par l’exploitant, mots de passe hors dépôt)
-- ---------------------------------------------------------------------
-- CREATE ROLE tav_migrator LOGIN;                 -- propriétaire du schéma
-- CREATE ROLE tav_app LOGIN NOBYPASSRLS;          -- rôle de l’application

CREATE SCHEMA app;   -- fonctions de contexte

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

-- Lecture d’une ligne (t, c) par un admin ou une tâche
CREATE FUNCTION app.peut_lire(t uuid, c uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE app.role()
    WHEN 'super_admin'      THEN true
    WHEN 'admin_territoire' THEN t = app.territoire()
    WHEN 'systeme'          THEN t = app.territoire() AND (app.commune() IS NULL OR c IS NOT DISTINCT FROM app.commune() OR c IS NULL)
    WHEN 'admin_commune'    THEN t = app.territoire() AND c = app.commune()
    ELSE false END
$$;

-- Écriture : l’admin du territoire n’écrit dans une commune que si la route
-- d’intervention (journalisée) a posé app.commune_id.
CREATE FUNCTION app.peut_ecrire(t uuid, c uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT CASE app.role()
    WHEN 'super_admin'      THEN true
    WHEN 'admin_territoire' THEN t = app.territoire() AND (c IS NULL OR c = app.commune())
    WHEN 'systeme'          THEN t = app.territoire() AND (c IS NULL OR c = app.commune())
    WHEN 'admin_commune'    THEN t = app.territoire() AND c = app.commune()
    ELSE false END
$$;

-- Habitant : uniquement sa commune (ou le territoire pour commune_id NULL)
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
  nom         text NOT NULL,                     -- « Terres du Val de Loire »
  logo_media  uuid,
  fictif      boolean NOT NULL DEFAULT false,    -- recette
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
  -- données officielles synchronisées, verrouillées (BF-13)
  codes_postaux text[] NOT NULL DEFAULT '{}',
  population    integer,
  latitude      numeric(9,6),                    -- mairie principale
  longitude     numeric(9,6),
  departement   char(3),
  sync_le       timestamptz,
  active_le     timestamptz
);
CREATE INDEX ON commune (territoire_id);

-- Résolution par le Host ET le chemin (décisions 0002 et 0015).
--   app.beaugency.fr            + '/'                   (domaine propre)
--   recette.exemple             + '/rozieres-en-beauce/' (adresse provisoire)
-- Choix définitif une fois la commune lancée (BT-10).
CREATE TABLE domaine (
  hote          text NOT NULL CHECK (hote = lower(hote)),
  chemin        text NOT NULL DEFAULT '/' CHECK (chemin ~ '^/([a-z0-9-]+/)?$'),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid REFERENCES commune,         -- NULL = adresse du territoire
  type          text NOT NULL CHECK (type IN ('plateforme', 'propre', 'provisoire')),
  cree_le       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (hote, chemin)
);
CREATE UNIQUE INDEX domaine_une_adresse_par_commune ON domaine (commune_id) WHERE commune_id IS NOT NULL;

CREATE TABLE palette_couleur (                    -- palette fermée (décision 0011)
  code        text PRIMARY KEY,
  libelle     text NOT NULL,
  jetons      jsonb NOT NULL                       -- principale, texte, fond, sombre…
);

CREATE TABLE module (                              -- catalogue (BF-05, BF-16)
  code        text PRIMARY KEY,                    -- actus, agenda, signaler, mel…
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
  commune_id     uuid REFERENCES commune,
  invite_par     uuid REFERENCES utilisateur,
  cree_le        timestamptz NOT NULL DEFAULT now(),
  CHECK ( (role = 'super_admin'      AND territoire_id IS NULL     AND commune_id IS NULL)
       OR (role = 'admin_territoire' AND territoire_id IS NOT NULL AND commune_id IS NULL)
       OR (role = 'admin_commune'    AND territoire_id IS NOT NULL AND commune_id IS NOT NULL) )
);
CREATE UNIQUE INDEX ON role_attribution (utilisateur_id, role, territoire_id, commune_id) NULLS NOT DISTINCT;

CREATE TABLE lien_connexion (
  jeton_hash     bytea PRIMARY KEY,                -- SHA-256, jamais le jeton
  utilisateur_id uuid NOT NULL REFERENCES utilisateur ON DELETE CASCADE,
  hote           text NOT NULL,                    -- le lien ne vaut que sur son domaine
  expire_le      timestamptz NOT NULL,             -- +15 min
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

-- Journal des actions des admins (sécurité, BF-03)
CREATE TABLE journal_admin (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  territoire_id  uuid,
  commune_id     uuid,
  utilisateur_id uuid NOT NULL,
  role           text NOT NULL,
  action         text NOT NULL,                    -- 'publication.supprimer'…
  intervention   boolean NOT NULL DEFAULT false,   -- admin territoire dans une commune
  cible          text,
  detail         jsonb,
  le             timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 4. Configuration de la commune (BT-04)
-- ---------------------------------------------------------------------
CREATE TABLE commune_identite (                   -- BF-20, BF-21
  commune_id    uuid PRIMARY KEY REFERENCES commune,
  territoire_id uuid NOT NULL REFERENCES territoire,
  nom_app       text NOT NULL,                     -- « Beaugency Avec Toi »
  nom_court     text NOT NULL CHECK (char_length(nom_court) <= 12),
  logo_media    uuid,
  photo_media   uuid,
  palette       text NOT NULL REFERENCES palette_couleur,
  personnage_media uuid,
  maj_le        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE commune_fiche (                      -- BF-13 : données pratiques
  commune_id    uuid PRIMARY KEY REFERENCES commune,
  territoire_id uuid NOT NULL REFERENCES territoire,
  adresse_mairie text,
  telephone     text,
  email         text,
  horaires      jsonb NOT NULL DEFAULT '[]',       -- préremplis (Annuaire), modifiables
  elus          jsonb NOT NULL DEFAULT '[]',       -- préremplis (RNE), à vérifier
  services      jsonb NOT NULL DEFAULT '[]',
  salles        jsonb NOT NULL DEFAULT '[]',
  sans_plu      boolean NOT NULL DEFAULT false,    -- BF-28
  plu_lien      text,
  urbanisme_contact text,
  verifiee_le   timestamptz,
  maj_le        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE commune_module (                     -- BF-16
  commune_id    uuid NOT NULL REFERENCES commune,
  territoire_id uuid NOT NULL REFERENCES territoire,
  module        text NOT NULL REFERENCES module,
  actif         boolean NOT NULL DEFAULT true,
  ordre         smallint NOT NULL,
  PRIMARY KEY (commune_id, module)
);

CREATE TABLE tuile (                              -- BF-25, BF-26, BF-27
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL REFERENCES commune,
  module        text REFERENCES module,            -- NULL = tuile externe
  libelle       text,
  icone         text,
  url           text CHECK (url IS NULL OR url ~ '^https://'),
  phrase_mel    text,
  rubrique      text,                              -- catégorie d’un lien externe (décision 0087)
  zone          text NOT NULL CHECK (zone IN ('accueil', 'plus')),
  ordre         smallint NOT NULL,
  visible       boolean NOT NULL DEFAULT true,
  CHECK (module IS NOT NULL OR (libelle IS NOT NULL AND url IS NOT NULL))
);

-- ---------------------------------------------------------------------
-- 5. Fichiers (décision 0007)
-- ---------------------------------------------------------------------
CREATE TABLE media (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid REFERENCES commune,
  cle_objet     text NOT NULL UNIQUE,              -- t/{siren}/c/{insee}/…
  type_mime     text NOT NULL,
  taille_octets integer NOT NULL CHECK (taille_octets > 0),
  prive         boolean NOT NULL DEFAULT false,
  texte_alt     text,
  cree_le       timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 6. Publications : actualités, agenda (BF-10, BF-06)
--    Pas d’alerte imposée par la comcom (décision du 5 décembre 2026) ;
--    les alertes officielles (météo, crues, eau) sont des données automatiques (BF-34).
-- ---------------------------------------------------------------------
CREATE TYPE canal AS ENUM ('commune', 'territoire');
CREATE TYPE type_publication AS ENUM ('actualite', 'evenement');

CREATE TABLE publication (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid REFERENCES commune,
  canal         canal NOT NULL,
  type          type_publication NOT NULL,
  titre         text NOT NULL,
  corps         text NOT NULL,
  debut         timestamptz,                       -- événement
  fin           timestamptz,
  lieu          text,
  photos        uuid[] NOT NULL DEFAULT '{}',      -- 1ʳᵉ = couverture
  source_ical   text,                              -- import iCal en lecture
  statut        text NOT NULL DEFAULT 'brouillon' CHECK (statut IN ('brouillon', 'programmee', 'publiee', 'archivee')),
  publie_le     timestamptz,
  notifier      boolean NOT NULL DEFAULT false,
  auteur_id     uuid REFERENCES utilisateur,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  CHECK ((canal = 'commune' AND commune_id IS NOT NULL) OR (canal = 'territoire' AND commune_id IS NULL))
);
CREATE INDEX ON publication (commune_id, statut, publie_le DESC);
CREATE INDEX ON publication (territoire_id, canal, statut, publie_le DESC);

-- Publication du territoire : communes ciblées (aucune ligne = toutes)
CREATE TABLE publication_cible (
  publication_id uuid NOT NULL REFERENCES publication ON DELETE CASCADE,
  territoire_id  uuid NOT NULL,
  commune_id     uuid NOT NULL REFERENCES commune,
  PRIMARY KEY (publication_id, commune_id)
);

-- Relais dans le fil d’une commune : un lien, jamais une copie
CREATE TABLE publication_relai (
  publication_id uuid NOT NULL REFERENCES publication ON DELETE CASCADE,
  territoire_id  uuid NOT NULL,
  commune_id     uuid NOT NULL REFERENCES commune,
  relaye_le      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (publication_id, commune_id)
);

-- Choix de la commune d’afficher le bandeau du territoire (BF-06)
CREATE TABLE commune_preference (
  commune_id    uuid PRIMARY KEY REFERENCES commune,
  territoire_id uuid NOT NULL,
  bandeau_territoire boolean NOT NULL DEFAULT true,
  rayon_evenements_km smallint NOT NULL DEFAULT 20  -- BF-31 (phase 2)
);

-- ---------------------------------------------------------------------
-- 7. Notifications push
-- ---------------------------------------------------------------------
CREATE TABLE push_abonnement (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL REFERENCES commune,  -- commune d’installation
  endpoint      text NOT NULL UNIQUE,
  cle_p256dh    text NOT NULL,
  cle_auth      text NOT NULL,
  ma_commune    boolean NOT NULL DEFAULT true,
  mon_territoire boolean NOT NULL DEFAULT true,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  echec_le      timestamptz
);

-- ---------------------------------------------------------------------
-- 8. Signalements (BF-11, BF-17, BF-54 ; décision 0014)
-- ---------------------------------------------------------------------
CREATE TABLE signalement_categorie (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL REFERENCES commune,
  libelle       text NOT NULL,
  destinataires text[] NOT NULL DEFAULT '{}',     -- e-mails de la mairie
  ordre         smallint NOT NULL,
  actif         boolean NOT NULL DEFAULT true,
  UNIQUE (id, commune_id)                         -- cible des FK composites
);

CREATE TYPE statut_signalement AS ENUM ('recu', 'en_cours', 'resolu', 'rejete');

CREATE TABLE signalement (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL REFERENCES commune,
  categorie_id  uuid NOT NULL,
  description   text NOT NULL CHECK (char_length(description) <= 2000),
  photo_media   uuid REFERENCES media,
  latitude      numeric(9,6),
  longitude     numeric(9,6),
  contact       text,                              -- facultatif (RGPD)
  statut        statut_signalement NOT NULL DEFAULT 'recu',
  suivi_jeton_hash bytea UNIQUE,                   -- suivi par l’habitant
  push_abonnement uuid REFERENCES push_abonnement ON DELETE SET NULL,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  clos_le       timestamptz,                       -- purge à +1 an
  -- ⛔ Une FK simple ignore la RLS : sans la commune dans la clé, un habitant
  -- de A pourrait rattacher son signalement à une catégorie de B.
  FOREIGN KEY (categorie_id, commune_id) REFERENCES signalement_categorie (id, commune_id)
);
CREATE INDEX ON signalement (commune_id, statut, cree_le);

CREATE TABLE signalement_evenement (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  signalement_id uuid NOT NULL REFERENCES signalement ON DELETE CASCADE,
  territoire_id  uuid NOT NULL,
  commune_id     uuid NOT NULL,
  statut         statut_signalement,
  reponse        text,                             -- visible par l’habitant
  note_interne   text,                             -- jamais poussée
  auteur_id      uuid REFERENCES utilisateur,
  le             timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 9. MEL (décision 0008, BF-55)
-- ---------------------------------------------------------------------
CREATE TABLE faq_entree (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid REFERENCES territoire,        -- NULL + commune NULL = plateforme
  commune_id    uuid REFERENCES commune,
  question      text NOT NULL,
  motif         text,                              -- regex sur la question normalisée
  reponse       text NOT NULL,
  priorite      smallint NOT NULL DEFAULT 100,
  source        text NOT NULL CHECK (source IN ('reprise_mat', 'arrivee', 'correction', 'saisie')),
  active        boolean NOT NULL DEFAULT true,
  maj_le        timestamptz NOT NULL DEFAULT now(),
  CHECK (commune_id IS NULL OR territoire_id IS NOT NULL)
);

CREATE TABLE mel_arbre (
  commune_id    uuid PRIMARY KEY REFERENCES commune,
  territoire_id uuid NOT NULL,
  arbre         jsonb NOT NULL,
  maj_le        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE mel_question (                        -- conservée 30 jours
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL,
  commune_id    uuid NOT NULL REFERENCES commune,
  question      text NOT NULL,
  reponse       text,
  origine       text NOT NULL CHECK (origine IN ('faq', 'arbre', 'cache', 'ia', 'aucune')),
  a_verifier    boolean NOT NULL DEFAULT false,
  traitee       text CHECK (traitee IN ('validee', 'corrigee', 'supprimee')),
  faq_id        uuid REFERENCES faq_entree,
  jetons_entree integer,
  jetons_sortie integer,
  cree_le       timestamptz NOT NULL DEFAULT now()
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
  horaires_ete  jsonb NOT NULL,                    -- [{jour, ouverture, fermeture}]
  horaires_hiver jsonb NOT NULL,
  bascule_ete   char(5) NOT NULL,                  -- 'MM-JJ'
  bascule_hiver char(5) NOT NULL,
  dechets_acceptes text[] NOT NULL DEFAULT '{}',
  actif         boolean NOT NULL DEFAULT true
);

CREATE TABLE dechetterie_fermeture (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dechetterie_id uuid NOT NULL REFERENCES dechetterie ON DELETE CASCADE,
  territoire_id  uuid NOT NULL,
  du             date NOT NULL,
  au             date NOT NULL CHECK (au >= du),
  motif          text NOT NULL
);

CREATE TABLE plu_regle (                           -- saisie par le super-admin
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL,
  commune_id    uuid NOT NULL REFERENCES commune,
  zone          text NOT NULL,                     -- 'UA', '1AU'…
  regles        jsonb NOT NULL,
  document_url  text NOT NULL,
  approuve_le   date NOT NULL,
  UNIQUE (commune_id, zone, approuve_le)
);

-- ---------------------------------------------------------------------
-- 11. Statistiques, supervision, anomalies
-- ---------------------------------------------------------------------
CREATE TABLE statistique_jour (                    -- agrégée, sans identifiant
  territoire_id uuid NOT NULL,
  commune_id    uuid NOT NULL,
  jour          date NOT NULL,
  cle           text NOT NULL,                     -- 'ouverture', 'installation', 'mel'…
  valeur        integer NOT NULL DEFAULT 0,
  PRIMARY KEY (commune_id, jour, cle)
);

CREATE TABLE anomalie (                            -- BF-50
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid,
  commune_id    uuid,
  auteur_id     uuid NOT NULL REFERENCES utilisateur,
  type          text NOT NULL CHECK (type IN ('bug', 'amelioration')),
  page          text NOT NULL,
  description   text NOT NULL,
  capture_media uuid REFERENCES media,
  statut        text NOT NULL DEFAULT 'ouverte',
  cree_le       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tache_execution (                     -- décision 0010
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tache      text NOT NULL,
  debut      timestamptz NOT NULL DEFAULT now(),
  fin        timestamptz,
  succes     boolean,
  detail     jsonb
);

CREATE TABLE referentiel_cache (                   -- geo.api, Annuaire, GPU…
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

-- Tables à double portée (territoire_id, commune_id) : même gabarit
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
-- Le suivi d’un signalement par l’habitant passe par app.suivi_signalement() (jeton).

-- Abonnements push : l’habitant crée ; seules les tâches lisent
CREATE POLICY public_creer ON push_abonnement FOR INSERT
  WITH CHECK (app.role() = 'public' AND territoire_id = app.territoire() AND commune_id = app.commune());
CREATE POLICY systeme_gerer ON push_abonnement FOR ALL
  USING (app.role() IN ('systeme', 'super_admin') AND app.peut_lire(territoire_id, commune_id))
  WITH CHECK (app.role() IN ('systeme', 'super_admin') AND app.peut_lire(territoire_id, commune_id));

-- Publications (canal commune / territoire, décision 0012)
CREATE POLICY lire_admin ON publication FOR SELECT USING (
  app.peut_lire(territoire_id, commune_id)
  OR (app.role() = 'admin_commune' AND canal = 'territoire' AND territoire_id = app.territoire())  -- pour relayer
);
CREATE POLICY ecrire_commune ON publication FOR ALL
  USING (canal = 'commune' AND app.role() IN ('admin_commune', 'admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, commune_id))
  WITH CHECK (canal = 'commune' AND app.role() IN ('admin_commune', 'admin_territoire', 'super_admin', 'systeme') AND app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY ecrire_territoire ON publication FOR ALL
  USING (canal = 'territoire' AND app.role() IN ('admin_territoire', 'super_admin', 'systeme') AND territoire_id = COALESCE(app.territoire(), territoire_id) AND app.peut_ecrire(territoire_id, NULL))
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

-- Territoire, communes, domaines : lecture dans le périmètre, écriture plateforme
CREATE POLICY lire ON territoire FOR SELECT USING (id = app.territoire() OR app.role() = 'super_admin');
CREATE POLICY ecrire ON territoire FOR ALL USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
CREATE POLICY lire ON commune FOR SELECT USING (territoire_id = app.territoire() OR app.role() = 'super_admin');  -- BF-35 : liste du territoire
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

-- Journal : ajout seul ; lecture dans son périmètre
CREATE POLICY ajouter ON journal_admin FOR INSERT WITH CHECK (app.role() <> 'aucun' AND app.role() <> 'public' AND utilisateur_id = app.utilisateur());
CREATE POLICY lire ON journal_admin FOR SELECT USING (
  app.role() = 'super_admin' OR (app.role() = 'admin_territoire' AND territoire_id = app.territoire())
  OR (app.role() = 'admin_commune' AND commune_id = app.commune()));

-- Anomalies : l’auteur crée, le super-admin traite
CREATE POLICY creer ON anomalie FOR INSERT WITH CHECK (auteur_id = app.utilisateur());
CREATE POLICY super ON anomalie FOR ALL USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');

-- =====================================================================
-- 13. Fonctions d’entrée SECURITY DEFINER (avant tout contexte)
--     Propriétaire : tav_migrator. search_path figé.
-- =====================================================================
-- Le préfixe de chemin le plus long l’emporte ; renvoie aussi le chemin,
-- qui devient la portée du manifest et du service worker.
CREATE FUNCTION app.resoudre_domaine(p_hote text, p_chemin text)
RETURNS TABLE (territoire_id uuid, commune_id uuid, statut statut_commune, chemin text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.territoire_id, d.commune_id, c.statut, d.chemin
  FROM domaine d LEFT JOIN commune c ON c.id = d.commune_id
  WHERE d.hote = lower(p_hote) AND left(p_chemin, length(d.chemin)) = d.chemin
  ORDER BY length(d.chemin) DESC
  LIMIT 1
$$;

-- Consomme un lien (usage unique, non expiré, sur son domaine) et ouvre une session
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

-- Suivi d’un signalement par l’habitant, sans compte
CREATE FUNCTION app.suivi_signalement(p_hash bytea)
RETURNS TABLE (statut statut_signalement, reponses text[], cree_le timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.statut,
         ARRAY(SELECT e.reponse FROM signalement_evenement e
               WHERE e.signalement_id = s.id AND e.reponse IS NOT NULL ORDER BY e.le),
         s.cree_le
  FROM signalement s
  WHERE s.suivi_jeton_hash = p_hash
    AND s.commune_id = app.commune()            -- le jeton ne vaut que sur son domaine
$$;

-- lien_connexion, session, tache_execution, referentiel_cache : aucun accès
-- direct de tav_app hors fonctions ci-dessus (REVOKE à la migration).

-- =====================================================================
-- 14. Droits
-- =====================================================================
-- GRANT USAGE ON SCHEMA app TO tav_app;
-- GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO tav_app;
-- REVOKE ALL ON lien_connexion, session FROM tav_app;
-- GRANT INSERT ON lien_connexion TO tav_app;
-- REVOKE UPDATE, DELETE ON journal_admin FROM tav_app;
