-- =====================================================================
-- T26 — Services intercommunaux (décision 0057).
--
-- Une fiche par service, saisie UNE fois par l’intercommunalité, affichée
-- dans toutes ses communes ou une sélection (règle de ciblage des
-- publications du territoire : sans cible = toutes). Les horaires sont
-- facultatifs et portent leur date de mise à jour ; sans eux, la fiche
-- renvoie au contact (leçon du LAEP de MAT, ADR-0028).
--
-- L’habitant lit par une fonction d’entrée (contexte public, territoire de
-- l’adresse, ciblage de la commune) ; la RLS du public ne voit pas les
-- tables. Une fiche publiée répond aussi dans MEL par une entrée de la FAQ du
-- territoire, liée à la fiche, que la base masque aux communes non ciblées.
-- =====================================================================

CREATE TABLE service_territoire (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id   uuid NOT NULL REFERENCES territoire,
  nom             text NOT NULL CHECK (length(btrim(nom)) BETWEEN 1 AND 120),
  categorie       text NOT NULL CHECK (categorie IN ('petite_enfance', 'jeunesse', 'emploi_demarches', 'culture', 'sport', 'social', 'autre')),
  description     text NOT NULL CHECK (length(description) <= 2000),
  telephone       text CHECK (length(telephone) <= 30),
  email           text CHECK (email ~ '^[^\s@,]{1,64}@[^\s@,]{1,253}\.[^\s@,]+$'),
  site            text CHECK (site ~ '^https://' AND length(site) <= 500),
  horaires        text CHECK (length(horaires) <= 1000),
  horaires_maj_le timestamptz,
  statut          text NOT NULL DEFAULT 'brouillon' CHECK (statut IN ('brouillon', 'publiee', 'archivee')),
  auteur_id       uuid REFERENCES utilisateur,
  cree_le         timestamptz NOT NULL DEFAULT now(),
  maj_le          timestamptz NOT NULL DEFAULT now(),
  -- Un horaire sans sa date se lirait comme celui du jour (leçon MAT, ADR-0033).
  CHECK (horaires IS NULL OR horaires_maj_le IS NOT NULL),
  UNIQUE (id, territoire_id)
);

-- Lieux : un ou plusieurs ; « itinérant » n’a pas d’adresse fixe. Les
-- coordonnées sont facultatives (sans elles, pas de distance, jamais devinée).
CREATE TABLE service_lieu (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  service_id    uuid NOT NULL,
  territoire_id uuid NOT NULL,
  libelle       text NOT NULL CHECK (length(btrim(libelle)) BETWEEN 1 AND 200),
  itinerant     boolean NOT NULL DEFAULT false,
  latitude      numeric(9, 6) CHECK (latitude BETWEEN -90 AND 90),
  longitude     numeric(9, 6) CHECK (longitude BETWEEN -180 AND 180),
  ordre         smallint NOT NULL,
  CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CHECK (NOT itinerant OR latitude IS NULL),
  FOREIGN KEY (service_id, territoire_id) REFERENCES service_territoire (id, territoire_id) ON DELETE CASCADE
);
CREATE INDEX ON service_lieu (service_id, ordre);

-- Communes ciblées (aucune ligne = toutes les communes du territoire).
CREATE TABLE service_cible (
  service_id    uuid NOT NULL,
  territoire_id uuid NOT NULL,
  commune_id    uuid NOT NULL,
  PRIMARY KEY (service_id, commune_id),
  FOREIGN KEY (service_id, territoire_id) REFERENCES service_territoire (id, territoire_id) ON DELETE CASCADE,
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

-- Entrée de FAQ liée à la fiche (une au plus) : réponse du territoire, tenue
-- à jour et désactivée avec elle.
ALTER TABLE faq_entree DROP CONSTRAINT faq_entree_source_check;
ALTER TABLE faq_entree ADD CONSTRAINT faq_entree_source_check
  CHECK (source IN ('reprise_mat', 'arrivee', 'correction', 'saisie', 'service'));
ALTER TABLE faq_entree ADD COLUMN service_id uuid UNIQUE;
ALTER TABLE faq_entree ADD CONSTRAINT faq_entree_service_fkey
  FOREIGN KEY (service_id, territoire_id) REFERENCES service_territoire (id, territoire_id) ON DELETE CASCADE;
ALTER TABLE faq_entree ADD CONSTRAINT faq_entree_service_check
  CHECK (service_id IS NULL OR (commune_id IS NULL AND territoire_id IS NOT NULL AND source = 'service'));

ALTER TABLE service_territoire ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_territoire FORCE ROW LEVEL SECURITY;
ALTER TABLE service_lieu ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_lieu FORCE ROW LEVEL SECURITY;
ALTER TABLE service_cible ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_cible FORCE ROW LEVEL SECURITY;

-- L’intercommunalité (et l’exploitation) seules ; aucune mairie, aucun public.
CREATE POLICY territoire_gerer ON service_territoire FOR ALL
  USING (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL));
CREATE POLICY territoire_gerer ON service_lieu FOR ALL
  USING (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL));
CREATE POLICY territoire_gerer ON service_cible FOR ALL
  USING (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL));

DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON service_territoire FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON service_lieu FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON service_cible FOR SELECT TO %I USING (true)', current_user);
END $$;

-- La fiche s’affiche-t-elle dans cette commune ? Publiée, et sans cible ou
-- ciblant la commune — test hors RLS (leçon de app.publication_pour_commune).
CREATE FUNCTION app.service_pour_commune(p_service uuid, p_commune uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM service_territoire s JOIN commune c ON c.id = p_commune AND c.territoire_id = s.territoire_id
     WHERE s.id = p_service AND s.statut = 'publiee'
       AND (NOT EXISTS (SELECT 1 FROM service_cible WHERE service_id = s.id)
            OR EXISTS (SELECT 1 FROM service_cible WHERE service_id = s.id AND commune_id = p_commune)))
$$;

-- Dans MEL, une entrée liée à une fiche n’existe, pour le public, que là où
-- la fiche s’affiche (politique RESTRICTIVE : elle s’ajoute aux autres).
CREATE POLICY service_cible_public ON faq_entree AS RESTRICTIVE FOR SELECT
  USING (service_id IS NULL OR app.role() <> 'public' OR app.service_pour_commune(service_id, app.commune()));

-- Les services du territoire de l’adresse qui s’affichent dans cette commune,
-- avec leurs lieux et la distance depuis la mairie (nulle sans coordonnées).
CREATE FUNCTION app.services_territoire()
RETURNS TABLE (id uuid, nom text, categorie text, description text, telephone text, email text, site text,
               horaires text, horaires_maj_le timestamptz, lieux jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.nom, s.categorie, s.description, s.telephone, s.email, s.site, s.horaires, s.horaires_maj_le,
         coalesce((SELECT jsonb_agg(jsonb_build_object(
                     'libelle', l.libelle, 'itinerant', l.itinerant,
                     'distance_km', app.distance_km(ici.latitude, ici.longitude, l.latitude, l.longitude)) ORDER BY l.ordre)
                     FROM service_lieu l WHERE l.service_id = s.id), '[]'::jsonb)
    FROM service_territoire s
    JOIN commune ici ON ici.id = app.commune() AND ici.territoire_id = app.territoire()
   WHERE app.role() = 'public' AND s.territoire_id = app.territoire()
     AND app.service_pour_commune(s.id, ici.id)
   ORDER BY s.categorie, s.nom
$$;

REVOKE EXECUTE ON FUNCTION app.service_pour_commune(uuid, uuid), app.services_territoire() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.service_pour_commune(uuid, uuid), app.services_territoire() TO tav_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON service_territoire, service_lieu, service_cible TO tav_app;

-- Écran « Services du territoire » : un module que la mairie peut ajouter à
-- son accueil (il n’entre pas dans la grille par défaut de MAT) ; l’écran
-- existe dans toutes les communes et figure au plan du site.
INSERT INTO module (code, libelle, phase, par_defaut, ancre, rubrique, sous_titre, icone, teinte)
VALUES ('services', 'Services du territoire', 1, false, 'services', 'annuaires', 'Petite enfance, emploi…', '🏢', '#e0e7ff')
ON CONFLICT (code) DO NOTHING;
