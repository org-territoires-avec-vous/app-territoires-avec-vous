-- =====================================================================
-- Agenda importé d’OpenAgenda (décision 0066, demande du porteur du
-- 13 décembre 2026), à côté de l’agenda iCal (migration 0009).
-- Les événements importés réutilisent `publication.source_ical` (identifiant
-- dans la source, préfixé « openagenda: ») : ils sont donc, comme ceux d’un
-- agenda iCal, non modifiables à la main (déclencheur proteger_import_ical).
-- =====================================================================

ALTER TABLE commune_preference
  ADD COLUMN agenda_openagenda      text CHECK (agenda_openagenda ~ '^[0-9]{1,12}$'),
  ADD COLUMN agenda_openagenda_le   timestamptz,
  ADD COLUMN agenda_openagenda_etat text;

-- Agendas OpenAgenda à importer (tâche horaire) : la commune, son code INSEE et
-- son nom (pour ne garder que les événements situés chez elle), le dernier import.
CREATE FUNCTION app.agendas_openagenda()
RETURNS TABLE (commune_id uuid, territoire_id uuid, agenda text, code_insee text, nom text, le timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.commune_id, p.territoire_id, p.agenda_openagenda, c.code_insee, c.nom, p.agenda_openagenda_le
    FROM commune_preference p JOIN commune c ON c.id = p.commune_id AND c.territoire_id = p.territoire_id
   WHERE p.agenda_openagenda IS NOT NULL
$$;

REVOKE EXECUTE ON FUNCTION app.agendas_openagenda() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.agendas_openagenda() TO tav_app;
