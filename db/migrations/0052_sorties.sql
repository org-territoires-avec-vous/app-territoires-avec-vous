-- =====================================================================
-- Sorties autour de nous (décision 0072, demande du porteur du 17 décembre
-- 2026) : l’écran « Événements » de MAT (« Sorties à 20 km »), avec un vrai
-- rayon.
--
-- • Les agendas OpenAgenda lus sont choisis par l’INTERCOMMUNALITÉ, pour tout
--   son territoire (sortie_agenda) : proposés depuis data/sorties-modeles.json
--   (les trois agendas de MAT, rattachés au Loiret) ou collés à la main.
--   Aucun agenda dans le code.
-- • Un événement n’est gardé que si SON LIEU a des coordonnées et se trouve
--   dans le rayon d’au moins une commune servie du territoire : la distance se
--   mesure au lieu de l’événement, et la frontière de la comcom ne compte pas.
--   Sans coordonnées, il n’est pas gardé (rien de deviné) ; l’état le compte.
-- • L’habitant voit ceux du rayon de SA mairie (app.sorties_autour) ; les
--   doublons (entre agendas, et avec l’agenda du territoire) sont écartés à
--   l’affichage (lib/sorties.js).
-- • Source en panne ⇒ rien n’est retiré, l’état nomme la panne.
-- =====================================================================

CREATE TABLE sortie_agenda (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  agenda        text NOT NULL CHECK (agenda ~ '^[0-9]{1,12}$'),
  nom           text NOT NULL CHECK (length(btrim(nom)) BETWEEN 1 AND 120),
  modele        text CHECK (modele ~ '^[a-z0-9-]{1,60}$'),
  auteur_id     uuid REFERENCES utilisateur,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  -- Dernière lecture réussie et ses comptes ; dernier échec et son motif.
  lu_le         timestamptz,
  lus           integer CHECK (lus >= 0),
  gardes        integer CHECK (gardes >= 0),
  sans_lieu     integer CHECK (sans_lieu >= 0),
  loin          integer CHECK (loin >= 0),
  echec_le      timestamptz,
  motif         text CHECK (length(motif) <= 300),
  UNIQUE (territoire_id, agenda),
  UNIQUE (id, territoire_id)
);

CREATE TABLE sortie (
  territoire_id uuid NOT NULL,
  agenda_id     uuid NOT NULL,
  uid           text NOT NULL CHECK (length(uid) BETWEEN 1 AND 40),
  titre         text NOT NULL CHECK (length(btrim(titre)) BETWEEN 1 AND 200),
  -- Jour de Paris et titre normalisé (« AAAA-MM-JJ|titre ») : la clé des doublons.
  cle           text NOT NULL CHECK (length(cle) BETWEEN 12 AND 260),
  debut         timestamptz NOT NULL,
  fin           timestamptz,
  lieu          text CHECK (length(lieu) <= 300),
  ville         text CHECK (length(ville) <= 120),
  latitude      numeric(9, 6) NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude     numeric(9, 6) NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  lien          text NOT NULL CHECK (lien ~ '^https://' AND length(lien) <= 500),
  PRIMARY KEY (agenda_id, uid),
  FOREIGN KEY (agenda_id, territoire_id) REFERENCES sortie_agenda (id, territoire_id) ON DELETE CASCADE
);
CREATE INDEX ON sortie (territoire_id, debut);

ALTER TABLE sortie_agenda ENABLE ROW LEVEL SECURITY;
ALTER TABLE sortie_agenda FORCE ROW LEVEL SECURITY;
ALTER TABLE sortie ENABLE ROW LEVEL SECURITY;
ALTER TABLE sortie FORCE ROW LEVEL SECURITY;

-- L’intercommunalité de leur territoire, et le super-admin ; une mairie, non.
CREATE POLICY territoire_lire ON sortie_agenda FOR SELECT
  USING (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_lire(territoire_id, NULL));
CREATE POLICY territoire_ecrire ON sortie_agenda FOR ALL
  USING (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_ecrire(territoire_id, NULL));
CREATE POLICY territoire_lire ON sortie FOR SELECT
  USING (app.role() IN ('admin_territoire', 'super_admin') AND app.peut_lire(territoire_id, NULL));
-- Les événements : écrits par la seule tâche (fonctions d’entrée) ; le
-- super-admin peut les reprendre (exploitation), comme l’annuaire (0046).
CREATE POLICY super_gerer ON sortie FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
DO $$ BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON sortie_agenda FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON sortie FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- Agendas à lire : jamais lus, ou lus il y a près de 3 heures (un échec est
-- retenté à l’heure suivante : lu_le n’avance qu’après une lecture réussie).
-- `p_territoire` : un seul territoire (bouton « Lire maintenant »), sans délai.
CREATE FUNCTION app.sorties_a_lire(p_territoire uuid)
RETURNS TABLE (id uuid, territoire_id uuid, agenda text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id, a.territoire_id, a.agenda FROM sortie_agenda a
   WHERE (p_territoire IS NULL AND (a.lu_le IS NULL OR a.lu_le < now() - interval '2 hours 59 minutes'))
      OR a.territoire_id = p_territoire
   ORDER BY a.lu_le NULLS FIRST, a.id
$$;

-- Écrit une lecture complète d’un agenda. Ne garde que les événements dont le
-- lieu est dans le rayon d’au moins une commune servie (et située) du
-- territoire ; les autres disparaissent. Renvoie le nombre gardé.
CREATE FUNCTION app.sorties_importer(p_agenda uuid, p_lus integer, p_sans_lieu integer, p_evenements jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  t uuid;
  n integer;
  total integer;
BEGIN
  SELECT territoire_id INTO t FROM sortie_agenda WHERE id = p_agenda;
  IF t IS NULL THEN RETURN NULL; END IF; -- retiré entre-temps
  CREATE TEMP TABLE lus ON COMMIT DROP AS
    SELECT e->>'uid' AS uid, e->>'titre' AS titre, e->>'cle' AS cle, (e->>'debut')::timestamptz AS debut,
           (e->>'fin')::timestamptz AS fin, e->>'lieu' AS lieu, e->>'ville' AS ville,
           (e->>'latitude')::numeric(9, 6) AS latitude, (e->>'longitude')::numeric(9, 6) AS longitude, e->>'lien' AS lien
      FROM jsonb_array_elements(p_evenements) e;
  SELECT count(*) INTO total FROM lus;
  DELETE FROM lus l WHERE NOT EXISTS (
    SELECT 1 FROM commune c LEFT JOIN commune_preference p ON p.commune_id = c.id
     WHERE c.territoire_id = t AND c.statut IN ('active', 'en_arrivee') AND c.latitude IS NOT NULL
       AND app.distance_km(c.latitude, c.longitude, l.latitude, l.longitude) <= coalesce(p.rayon_evenements_km, 15));
  DELETE FROM sortie s WHERE s.agenda_id = p_agenda AND NOT EXISTS (SELECT 1 FROM lus l WHERE l.uid = s.uid);
  INSERT INTO sortie (territoire_id, agenda_id, uid, titre, cle, debut, fin, lieu, ville, latitude, longitude, lien)
  SELECT t, p_agenda, uid, titre, cle, debut, fin, lieu, ville, latitude, longitude, lien FROM lus
  ON CONFLICT (agenda_id, uid) DO UPDATE SET titre = excluded.titre, cle = excluded.cle, debut = excluded.debut, fin = excluded.fin,
    lieu = excluded.lieu, ville = excluded.ville, latitude = excluded.latitude, longitude = excluded.longitude, lien = excluded.lien;
  SELECT count(*) INTO n FROM lus;
  UPDATE sortie_agenda SET lu_le = now(), lus = p_lus, gardes = n, sans_lieu = p_sans_lieu, loin = total - n, motif = NULL
   WHERE id = p_agenda;
  RETURN n;
END $$;

-- Une lecture ratée : on la note, les événements déjà lus restent.
CREATE FUNCTION app.sorties_echec(p_agenda uuid, p_motif text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE sortie_agenda SET echec_le = now(), motif = left(p_motif, 300) WHERE id = p_agenda
$$;

-- Pour l’habitant de la commune de l’adresse : les événements à venir (ou en
-- cours) dont le lieu est dans le rayon de sa mairie, avec leur distance.
CREATE FUNCTION app.sorties_autour()
RETURNS TABLE (agenda_id uuid, agenda text, uid text, titre text, cle text, debut timestamptz, fin timestamptz,
               lieu text, ville text, lien text, distance_km numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH ici AS (
    SELECT c.latitude AS lat, c.longitude AS lon,
           coalesce((SELECT rayon_evenements_km FROM commune_preference WHERE commune_id = c.id), 15) AS rayon
      FROM commune c
     WHERE c.id = app.commune() AND c.territoire_id = app.territoire() AND app.role() = 'public' AND c.latitude IS NOT NULL
  ), s AS (
    SELECT s.*, app.distance_km(ici.lat, ici.lon, s.latitude, s.longitude) AS d, ici.rayon
      FROM sortie s, ici
     WHERE s.territoire_id = app.territoire() AND coalesce(s.fin, s.debut) >= now()
  )
  SELECT s.agenda_id, a.nom, s.uid, s.titre, s.cle, s.debut, s.fin, s.lieu, s.ville, s.lien, s.d
    FROM s JOIN sortie_agenda a ON a.id = s.agenda_id AND a.territoire_id = s.territoire_id
   WHERE s.d <= s.rayon
   ORDER BY s.debut, a.cree_le, a.id, s.uid
   LIMIT 300
$$;

-- Pour l’habitant : les agendas suivis et l’état de leur lecture (une panne se dit).
CREATE FUNCTION app.sorties_agendas()
RETURNS TABLE (nom text, lu_le timestamptz, echec_le timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.nom, a.lu_le, a.echec_le FROM sortie_agenda a
   WHERE app.role() = 'public' AND a.territoire_id = app.territoire()
   ORDER BY a.cree_le, a.id
$$;

-- Pour la console de l’intercommunalité : titre et début des manifestations à
-- venir de l’agenda du territoire, pour compter les doublons écartés.
CREATE FUNCTION app.sorties_publications()
RETURNS TABLE (titre text, debut timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.titre, p.debut FROM publication p
   WHERE app.role() IN ('admin_territoire', 'super_admin') AND p.territoire_id = app.territoire()
     AND p.type = 'evenement' AND p.statut = 'publiee' AND p.debut IS NOT NULL
     AND coalesce(p.fin, p.debut) >= now()
   LIMIT 2000
$$;

REVOKE EXECUTE ON FUNCTION app.sorties_a_lire(uuid), app.sorties_importer(uuid, integer, integer, jsonb), app.sorties_echec(uuid, text),
  app.sorties_autour(), app.sorties_agendas(), app.sorties_publications() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sorties_a_lire(uuid), app.sorties_importer(uuid, integer, integer, jsonb), app.sorties_echec(uuid, text),
  app.sorties_autour(), app.sorties_agendas(), app.sorties_publications() TO tav_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sortie_agenda TO tav_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sortie TO tav_app; -- écriture : super-admin seul (politique super_gerer)

-- Tuile « Événements » (🎭, « Sorties autour de nous », comme MAT) :
-- FACULTATIVE (porteur, 17 décembre 2026) — une 17ᵉ tuile par défaut dépassait
-- le plafond d’écart des trois colonnes du bureau (décision 0029). L’écran
-- existe partout et figure au plan du site ; la mairie ajoute la tuile depuis
-- sa console (« Ajouter une tuile »), rangée dans « Actualité et calendrier »
-- avec « Marchés ».
INSERT INTO module (code, libelle, phase, par_defaut, ancre, rubrique, sous_titre, icone, teinte)
VALUES ('sorties', 'Événements', 1, false, 'sorties', 'actualite', 'Sorties autour de nous', '🎭', '#ede9fe')
ON CONFLICT (code) DO NOTHING;
