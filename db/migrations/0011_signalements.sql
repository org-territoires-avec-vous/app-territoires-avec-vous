-- =====================================================================
-- T14 — Signalements (BF-11, BF-17, BF-54 ; décision 0014).
-- L’habitant signale sans compte, dans le contexte « public » de SA commune.
-- Le suivi passe par un jeton haché ; seule la réponse publique et le statut
-- sortent, jamais la note interne.
-- =====================================================================

-- Rattacher un signalement à l’abonnement push du navigateur qui l’a envoyé :
-- l’habitant ne lit pas `push_abonnement`, la fonction ne rend que l’identifiant
-- d’un abonnement de CETTE commune.
CREATE FUNCTION app.abonnement_de_la_commune(p_endpoint text)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id FROM push_abonnement
   WHERE endpoint = p_endpoint AND commune_id = app.commune() AND app.role() = 'public'
$$;

-- Destinataires de l’e-mail et notification de l’habitant : lus par le serveur
-- en contexte « systeme » de la commune (politiques existantes).
-- Notification d’un changement : l’abonnement rattaché au signalement, lu par
-- une fonction qui ne rend que de quoi envoyer, pour CE signalement.
CREATE FUNCTION app.abonnement_du_signalement(p_signalement uuid)
RETURNS TABLE (id uuid, endpoint text, cle_p256dh text, cle_auth text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id, a.endpoint, a.cle_p256dh, a.cle_auth
    FROM signalement s JOIN push_abonnement a ON a.id = s.push_abonnement AND a.commune_id = s.commune_id
   WHERE s.id = p_signalement AND a.echec_le IS NULL
     AND app.peut_ecrire(s.territoire_id, s.commune_id)
$$;

-- Le suivi renvoie aussi la catégorie et la date des réponses (lecture seule).
DROP FUNCTION app.suivi_signalement(bytea);
CREATE FUNCTION app.suivi_signalement(p_hash bytea)
RETURNS TABLE (statut statut_signalement, categorie text, reponses jsonb, cree_le timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.statut, c.libelle,
         coalesce((SELECT jsonb_agg(jsonb_build_object('texte', e.reponse, 'le', e.le) ORDER BY e.le)
                     FROM signalement_evenement e
                    WHERE e.signalement_id = s.id AND e.reponse IS NOT NULL), '[]'::jsonb),
         s.cree_le
    FROM signalement s JOIN signalement_categorie c ON c.id = s.categorie_id
   WHERE s.suivi_jeton_hash = p_hash
     AND s.commune_id = app.commune()
     AND app.role() = 'public'
$$;

DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON signalement_categorie FOR SELECT TO %I USING (true)', current_user);
END $$;

REVOKE EXECUTE ON FUNCTION app.abonnement_de_la_commune(text), app.abonnement_du_signalement(uuid), app.suivi_signalement(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.abonnement_de_la_commune(text), app.abonnement_du_signalement(uuid), app.suivi_signalement(bytea) TO tav_app;
