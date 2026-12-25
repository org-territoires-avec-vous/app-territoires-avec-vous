-- Notifications de la mairie (décision 0090) : qui reçoit un e-mail pour les
-- signalements et les idées, et à quel rythme (à chaque envoi, résumé quotidien,
-- aucun).
--   • une ligne par destinataire, plus une ligne « mairie » (email NULL :
--     l’adresse de la fiche, qui reçoit ce que personne d’autre ne reçoit) ;
--   • les catégories de signalement d’un destinataire restent dans
--     signalement_categorie.destinataires (source unique) ; ses thèmes d’idées ici ;
--   • signalements_le, idees_le : tout ce qui précède a déjà été résumé.
CREATE TABLE notification_destinataire (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id   uuid NOT NULL REFERENCES territoire,
  commune_id      uuid NOT NULL,
  email           text CHECK (char_length(email) BETWEEN 3 AND 320 AND email = lower(email)),
  signalements    text NOT NULL DEFAULT 'immediat' CHECK (signalements IN ('immediat', 'quotidien', 'aucun')),
  idees           text NOT NULL DEFAULT 'quotidien' CHECK (idees IN ('immediat', 'quotidien', 'aucun')),
  themes          text[] NOT NULL DEFAULT '{}'
    CHECK (themes <@ ARRAY['voirie', 'environnement', 'animations', 'services', 'enfance', 'application', 'autre']),
  signalements_le timestamptz NOT NULL DEFAULT now(),
  idees_le        timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (commune_id, email),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
ALTER TABLE notification_destinataire ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_destinataire FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_lire ON notification_destinataire FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY admin_ecrire ON notification_destinataire FOR ALL
  USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id));
GRANT SELECT, INSERT, UPDATE, DELETE ON notification_destinataire TO tav_app;

-- Communes où le résumé quotidien peut avoir quelque chose à dire. Aucun
-- contenu : la tâche relit chaque commune dans son propre contexte.
CREATE FUNCTION app.communes_a_resumer()
RETURNS TABLE (territoire_id uuid, commune_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT territoire_id, commune_id FROM signalement WHERE cree_le > now() - interval '30 days'
  UNION
  SELECT territoire_id, commune_id FROM idee WHERE cree_le > now() - interval '30 days'
$$;
REVOKE EXECUTE ON FUNCTION app.communes_a_resumer() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.communes_a_resumer() TO tav_app;
