-- =====================================================================
-- T31 — Entreprises et associations, publiées sans relecture (décision 0067).
--
-- annuaire_fiche : ce que la tâche hebdomadaire a lu (page « associations »
--   du site communal, Sirene pour les entreprises). Elle est REMPLACÉE à
--   chaque lecture réussie ; une source en panne ne retire rien.
-- annuaire_masque : le seul geste de la mairie, facultatif. Il survit aux
--   lectures suivantes (clé : SIRET ou nom normalisé), même si la fiche
--   disparaît puis revient.
-- Le site de la mairie (commune_fiche.site_internet) vient de l’Annuaire de
-- l’administration au préremplissage ; la mairie peut le corriger.
-- =====================================================================

ALTER TABLE commune_fiche
  ADD COLUMN site_internet text CHECK (site_internet ~ '^https://' AND length(site_internet) <= 500);

ALTER TABLE commune_preference
  ADD COLUMN associations_page text CHECK (associations_page ~ '^https://' AND length(associations_page) <= 500),
  ADD COLUMN associations_le   timestamptz,   -- dernière lecture appliquée
  ADD COLUMN associations_essai_le timestamptz, -- dernière tentative (un échec est retenté le lendemain)
  ADD COLUMN associations_etat text CHECK (length(associations_etat) <= 300),
  ADD COLUMN associations_url  text CHECK (associations_url ~ '^https://' AND length(associations_url) <= 500),
  ADD COLUMN entreprises_le    timestamptz,
  ADD COLUMN entreprises_essai_le timestamptz,
  ADD COLUMN entreprises_etat  text CHECK (length(entreprises_etat) <= 300);

CREATE TABLE annuaire_fiche (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  genre         text NOT NULL CHECK (genre IN ('association', 'entreprise')),
  -- « siret:<14 chiffres> » (Sirene) ou « nom:<nom normalisé> » (site communal).
  cle           text NOT NULL CHECK (cle ~ '^(siret:[0-9]{14}|nom:[a-z0-9 ]{1,200})$'),
  nom           text NOT NULL CHECK (length(btrim(nom)) BETWEEN 1 AND 200),
  activite      text CHECK (length(activite) <= 200),
  description   text CHECK (length(description) <= 2000),
  adresse       text CHECK (length(adresse) <= 300),
  telephone     text CHECK (length(telephone) <= 30),
  email         text CHECK (email ~ '^[^\s@,]{1,64}@[^\s@,]{1,253}\.[^\s@,]+$'),
  site          text CHECK (site ~ '^https?://' AND length(site) <= 500),
  source        text NOT NULL CHECK (source IN ('site_commune', 'sirene')),
  source_url    text CHECK (source_url ~ '^https://' AND length(source_url) <= 500),
  lu_le         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (commune_id, genre, cle),
  CHECK ((genre = 'association') = (source = 'site_commune')),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
CREATE INDEX ON annuaire_fiche (commune_id, genre, nom);

CREATE TABLE annuaire_masque (
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  genre         text NOT NULL CHECK (genre IN ('association', 'entreprise')),
  cle           text NOT NULL CHECK (cle ~ '^(siret:[0-9]{14}|nom:[a-z0-9 ]{1,200})$'),
  nom           text NOT NULL CHECK (length(btrim(nom)) BETWEEN 1 AND 200),
  motif         text NOT NULL CHECK (length(btrim(motif)) BETWEEN 1 AND 300),
  auteur_id     uuid REFERENCES utilisateur,
  le            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (commune_id, genre, cle),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

ALTER TABLE annuaire_fiche ENABLE ROW LEVEL SECURITY;
ALTER TABLE annuaire_fiche FORCE ROW LEVEL SECURITY;
ALTER TABLE annuaire_masque ENABLE ROW LEVEL SECURITY;
ALTER TABLE annuaire_masque FORCE ROW LEVEL SECURITY;

-- Fiches : lues par les consoles de la commune, écrites par la tâche seule.
CREATE POLICY admin_lire ON annuaire_fiche FOR SELECT
  USING (app.role() IN ('admin_commune', 'admin_territoire', 'super_admin') AND app.peut_lire(territoire_id, commune_id));
-- Écriture : l’import (systeme) et l’exploitation (super-admin), comme les
-- données officielles (0004) ; jamais une mairie (elle masque, elle n’édite pas).
CREATE POLICY systeme_gerer ON annuaire_fiche FOR ALL
  USING (app.role() IN ('systeme', 'super_admin') AND app.peut_ecrire(territoire_id, commune_id))
  WITH CHECK (app.role() IN ('systeme', 'super_admin') AND app.peut_ecrire(territoire_id, commune_id));
-- Masques : la mairie (et l’intervention journalisée) ; jamais le public.
CREATE POLICY admin_lire ON annuaire_masque FOR SELECT
  USING (app.role() IN ('admin_commune', 'admin_territoire', 'super_admin') AND app.peut_lire(territoire_id, commune_id));
CREATE POLICY admin_ecrire ON annuaire_masque FOR ALL
  USING (app.role() IN ('admin_commune', 'admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, commune_id))
  WITH CHECK (app.role() IN ('admin_commune', 'admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, commune_id));
DO $$ BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON annuaire_fiche FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON annuaire_masque FOR SELECT TO %I USING (true)', current_user);
END $$;

-- L’annuaire de la commune de l’adresse, sans les fiches masquées.
CREATE FUNCTION app.annuaire(p_genre text)
RETURNS TABLE (id uuid, nom text, activite text, description text, adresse text, telephone text, email text,
               site text, source text, source_url text, lu_le timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT f.id, f.nom, f.activite, f.description, f.adresse, f.telephone, f.email, f.site, f.source, f.source_url, f.lu_le
    FROM annuaire_fiche f
   WHERE app.role() = 'public' AND f.commune_id = app.commune() AND f.territoire_id = app.territoire()
     AND f.genre = p_genre
     AND NOT EXISTS (SELECT 1 FROM annuaire_masque m WHERE m.commune_id = f.commune_id AND m.genre = f.genre AND m.cle = f.cle)
   ORDER BY f.activite NULLS LAST, f.nom
$$;

-- Communes à lire par la tâche : servies, avec ce qu’il faut pour les deux sources.
CREATE FUNCTION app.annuaires_a_lire()
RETURNS TABLE (commune_id uuid, territoire_id uuid, code_insee text, nom text, site_internet text,
               associations_page text, associations_le timestamptz, associations_essai_le timestamptz,
               entreprises_le timestamptz, entreprises_essai_le timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.territoire_id, c.code_insee::text, c.nom, f.site_internet, p.associations_page, p.associations_le, p.associations_essai_le,
         p.entreprises_le, p.entreprises_essai_le
    FROM commune c
    LEFT JOIN commune_fiche f ON f.commune_id = c.id
    LEFT JOIN commune_preference p ON p.commune_id = c.id
   WHERE c.statut IN ('active', 'en_arrivee')
$$;

REVOKE EXECUTE ON FUNCTION app.annuaire(text), app.annuaires_a_lire() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.annuaire(text), app.annuaires_a_lire() TO tav_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON annuaire_fiche, annuaire_masque TO tav_app;

-- Les écrans « Associations » et « Entreprises et services » existent déjà
-- (tuiles de MAT, migration 0017) : ils cessent d’être « à venir ».
