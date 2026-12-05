-- =====================================================================
-- T13 — Actualités, agenda, notifications (BF-10, BF-06).
-- =====================================================================

-- Agenda importé par lien iCal (lecture seule, pendant la transition).
ALTER TABLE commune_preference
  ADD COLUMN agenda_ical_url  text CHECK (agenda_ical_url ~ '^https://'),
  ADD COLUMN agenda_ical_le   timestamptz,
  ADD COLUMN agenda_ical_etat text;

-- Un événement importé est identifié par son UID dans l’agenda source.
CREATE UNIQUE INDEX publication_ical ON publication (commune_id, source_ical) WHERE source_ical IS NOT NULL;

-- Événements importés : ni créés, ni modifiés, ni supprimés par une mairie ou
-- le territoire. Seuls l’import (rôle systeme) et l’exploitation (super-admin) y touchent.
CREATE FUNCTION app.proteger_import_ical() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF app.role() NOT IN ('systeme', 'super_admin') AND (
       (TG_OP <> 'INSERT' AND OLD.source_ical IS NOT NULL)
    OR (TG_OP <> 'DELETE' AND NEW.source_ical IS NOT NULL)) THEN
    RAISE EXCEPTION 'événement importé d’un agenda iCal : non modifiable' USING ERRCODE = '42501';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER proteger_import_ical BEFORE INSERT OR UPDATE OR DELETE ON publication
  FOR EACH ROW EXECUTE FUNCTION app.proteger_import_ical();

-- Fonctions d’entrée des tâches planifiées (une seule instance, toutes communes).
DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON publication FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON commune_preference FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON push_abonnement FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- Publications programmées arrivées à échéance : publiées, et renvoyées pour
-- la notification. Atomique : deux instances ne publient pas deux fois.
CREATE FUNCTION app.publier_programmees()
RETURNS TABLE (id uuid, territoire_id uuid, commune_id uuid, canal canal, notifier boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE publication p SET statut = 'publiee'
   WHERE p.statut = 'programmee' AND p.publie_le <= now()
  RETURNING p.id, p.territoire_id, p.commune_id, p.canal, p.notifier
$$;

-- Agendas iCal à importer : toutes les communes qui en ont déclaré un.
CREATE FUNCTION app.agendas_ical()
RETURNS TABLE (commune_id uuid, territoire_id uuid, url text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT commune_id, territoire_id, agenda_ical_url FROM commune_preference WHERE agenda_ical_url IS NOT NULL
$$;

-- Abonnement push depuis l’application d’UNE commune (contexte public). Le même
-- navigateur qui se réabonne remet l’abonnement en service (echec_le effacé :
-- le re-raccordement passe avant tout garde-fou, leçon ADR-0034 de MAT). Un
-- endpoint déjà rattaché à une autre commune n’est pas déplacé.
CREATE FUNCTION app.enregistrer_abonnement(p_endpoint text, p_p256dh text, p_auth text, p_ma_commune boolean, p_mon_territoire boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF app.role() <> 'public' OR app.commune() IS NULL THEN RETURN false; END IF;
  INSERT INTO push_abonnement AS a (territoire_id, commune_id, endpoint, cle_p256dh, cle_auth, ma_commune, mon_territoire)
  VALUES (app.territoire(), app.commune(), p_endpoint, p_p256dh, p_auth, p_ma_commune, p_mon_territoire)
  ON CONFLICT (endpoint) DO UPDATE SET cle_p256dh = EXCLUDED.cle_p256dh, cle_auth = EXCLUDED.cle_auth,
    ma_commune = EXCLUDED.ma_commune, mon_territoire = EXCLUDED.mon_territoire, echec_le = NULL
   WHERE a.commune_id = EXCLUDED.commune_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

-- Désabonnement volontaire : plus aucune notification, la ligne reste (un
-- signalement peut y être rattaché).
CREATE FUNCTION app.retirer_abonnement(p_endpoint text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE n int;
BEGIN
  IF app.role() <> 'public' OR app.commune() IS NULL THEN RETURN false; END IF;
  UPDATE push_abonnement SET ma_commune = false, mon_territoire = false
   WHERE endpoint = p_endpoint AND commune_id = app.commune();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n = 1;
END $$;

REVOKE EXECUTE ON FUNCTION app.publier_programmees(), app.agendas_ical(),
  app.enregistrer_abonnement(text, text, text, boolean, boolean), app.retirer_abonnement(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.publier_programmees(), app.agendas_ical(),
  app.enregistrer_abonnement(text, text, text, boolean, boolean), app.retirer_abonnement(text) TO tav_app;
