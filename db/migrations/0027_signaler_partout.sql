-- =====================================================================
-- Signaler partout sur le territoire (décision 0056, T24) : le signalement
-- va à la mairie du LIEU, pas à celle de l’adresse de l’application.
--
-- L’écriture se fait dans le contexte « public » de la commune du lieu —
-- exactement ce qu’obtiendrait l’habitant en ouvrant son application —, après
-- vérification par le serveur que cette commune est servie et du même
-- territoire (app.communes_du_territoire) : aucun privilège nouveau, la RLS
-- d’insertion reste celle de 0002. La commune d’origine (celle de
-- l’application qui a envoyé) est gardée : le suivi et le push y retournent.
-- =====================================================================

ALTER TABLE signalement ADD COLUMN commune_origine_id uuid;
UPDATE signalement SET commune_origine_id = commune_id WHERE commune_origine_id IS NULL;
ALTER TABLE signalement ALTER COLUMN commune_origine_id SET NOT NULL;
-- Une insertion qui ne la donne pas (jeux d’essai, import) : la commune du
-- signalement, c’est-à-dire le comportement d’avant (signalé chez soi).
CREATE FUNCTION app.origine_par_defaut() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.commune_origine_id := coalesce(NEW.commune_origine_id, NEW.commune_id);
  RETURN NEW;
END $$;
CREATE TRIGGER origine_par_defaut BEFORE INSERT ON signalement
  FOR EACH ROW EXECUTE FUNCTION app.origine_par_defaut();
-- Même territoire que le signalement (FK composite, décision 0018).
ALTER TABLE signalement ADD CONSTRAINT signalement_origine_fkey
  FOREIGN KEY (commune_origine_id, territoire_id) REFERENCES commune (id, territoire_id);

-- L’abonnement push est celui de l’application qui a envoyé : il appartient
-- à la commune d’ORIGINE, plus forcément à celle du signalement.
ALTER TABLE signalement DROP CONSTRAINT signalement_push_abonnement_commune_id_fkey;
ALTER TABLE signalement ADD CONSTRAINT signalement_push_abonnement_origine_fkey
  FOREIGN KEY (push_abonnement, commune_origine_id) REFERENCES push_abonnement (id, commune_id)
  ON DELETE SET NULL (push_abonnement);
CREATE INDEX ON signalement (commune_origine_id);

-- Notification : l’abonnement rattaché au signalement, côté commune d’origine.
CREATE OR REPLACE FUNCTION app.abonnement_du_signalement(p_signalement uuid)
RETURNS TABLE (id uuid, endpoint text, cle_p256dh text, cle_auth text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id, a.endpoint, a.cle_p256dh, a.cle_auth
    FROM signalement s JOIN push_abonnement a ON a.id = s.push_abonnement AND a.commune_id = s.commune_origine_id
   WHERE s.id = p_signalement AND a.echec_le IS NULL
     AND app.peut_ecrire(s.territoire_id, s.commune_id)
$$;

-- Suivi : le jeton vaut sur l’adresse de la commune du signalement ET sur
-- celle de l’application qui l’a envoyé, nulle part ailleurs. Il rend aussi
-- le nom de la commune du signalement (« Mes signalements » le nomme).
DROP FUNCTION app.suivi_signalement(bytea);
CREATE FUNCTION app.suivi_signalement(p_hash bytea)
RETURNS TABLE (statut statut_signalement, categorie text, reponses jsonb, cree_le timestamptz, commune text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.statut, c.libelle,
         coalesce((SELECT jsonb_agg(jsonb_build_object('texte', e.reponse, 'le', e.le) ORDER BY e.le)
                     FROM signalement_evenement e
                    WHERE e.signalement_id = s.id AND e.reponse IS NOT NULL), '[]'::jsonb),
         s.cree_le, co.nom
    FROM signalement s
    JOIN signalement_categorie c ON c.id = s.categorie_id
    JOIN commune co ON co.id = s.commune_id
   WHERE s.suivi_jeton_hash = p_hash
     AND s.territoire_id = app.territoire()
     AND app.commune() IN (s.commune_id, s.commune_origine_id)
     AND app.role() = 'public'
$$;

-- Commune d’un point (code INSEE rendu par geo.api.gouv.fr) : dans le
-- territoire de l’adresse seulement, servie ou non. Pour une commune non
-- servie, le téléphone et l’e-mail de sa fiche s’ils sont connus (on renvoie
-- vers sa mairie, rien d’inventé : un champ absent reste nul).
CREATE FUNCTION app.commune_du_point(p_insee text)
RETURNS TABLE (id uuid, nom text, servie boolean, telephone text, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.nom, c.statut IN ('active', 'en_arrivee'), f.telephone, f.email
    FROM commune c LEFT JOIN commune_fiche f ON f.commune_id = c.id
   WHERE app.role() = 'public' AND app.commune() IS NOT NULL
     AND c.territoire_id = app.territoire() AND c.code_insee = p_insee
$$;

-- La fonction d’entrée lit la fiche d’une autre commune (téléphone, e-mail) :
-- la RLS étant forcée, son propriétaire a besoin d’une politique, comme les
-- autres fonctions d’entrée (0011, 0014, 0018).
DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree_lire ON commune_fiche FOR SELECT TO %I USING (true)', current_user);
END $$;

REVOKE EXECUTE ON FUNCTION app.abonnement_du_signalement(uuid), app.suivi_signalement(bytea), app.commune_du_point(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.abonnement_du_signalement(uuid), app.suivi_signalement(bytea), app.commune_du_point(text) TO tav_app;
