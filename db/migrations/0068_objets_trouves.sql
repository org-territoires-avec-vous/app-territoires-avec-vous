-- =====================================================================
-- Objets trouvés (décision 0091 ; demande du porteur, 26 décembre 2026).
--
-- La mairie publie les objets qu’on lui rapporte ; l’habitant de la commune
-- voit ceux qui attendent leur propriétaire. Ni photo, ni nom, ni numéro : la
-- mairie remet l’objet à qui sait le décrire. Un objet rendu quitte la liste.
-- =====================================================================
CREATE TABLE objet_trouve (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  nom           text NOT NULL CHECK (length(btrim(nom)) BETWEEN 1 AND 120),
  lieu          text CHECK (length(btrim(lieu)) BETWEEN 1 AND 200),
  trouve_le     date NOT NULL,
  rendu         boolean NOT NULL DEFAULT false,
  auteur_id     uuid REFERENCES utilisateur,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  maj_le        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
CREATE INDEX ON objet_trouve (territoire_id, commune_id, trouve_le DESC);

ALTER TABLE objet_trouve ENABLE ROW LEVEL SECURITY;
ALTER TABLE objet_trouve FORCE ROW LEVEL SECURITY;
CREATE POLICY admin_lire ON objet_trouve FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY admin_ecrire ON objet_trouve FOR ALL USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY public_lire ON objet_trouve FOR SELECT USING (app.public_voit(territoire_id, commune_id) AND NOT rendu);
GRANT SELECT, INSERT, UPDATE, DELETE ON objet_trouve TO tav_app;

-- Tuile par défaut. « Démarches et services » par rangées de deux : MEL et Je
-- viens d’emménager ; Mon village et Services du territoire ; Documents
-- officiels et Objets trouvés.
UPDATE module SET ordre_defaut = ordre_defaut + 2 WHERE ordre_defaut > 4 AND code <> 'services';
UPDATE module SET ordre_defaut = 4 WHERE code = 'services';
UPDATE module SET ordre_defaut = 5 WHERE code = 'documents';
INSERT INTO module (code, libelle, phase, par_defaut, ordre_defaut, ancre, rubrique, sous_titre, icone, teinte)
VALUES ('objets-trouves', 'Objets trouvés', 1, true, 6, 'objets-trouves', 'demarches', 'En mairie', '🔑', '#fef3c7')
ON CONFLICT (code) DO NOTHING;

-- Grilles déjà enregistrées : « Objets trouvés » se place à la fin de la
-- catégorie. Là où la mairie n’a pas touché à l’ordre de cette catégorie (celui
-- laissé par la migration 0067), « Services du territoire » passe aussi devant
-- « Documents officiels » ; sinon son ordre est gardé.
SELECT set_config('app.role', 'super_admin', true);
INSERT INTO tuile (territoire_id, commune_id, module, zone, ordre, visible)
SELECT t.territoire_id, t.commune_id, 'objets-trouves', 'accueil', max(t.ordre) + 1, true
  FROM tuile t
 WHERE t.zone = 'accueil'
 GROUP BY t.territoire_id, t.commune_id
HAVING NOT bool_or(t.module IS NOT DISTINCT FROM 'objets-trouves');

WITH g AS (
  SELECT x.id, x.commune_id, x.ordre, x.module, coalesce(x.module = 'objets-trouves', false) AS ajoutee,
         coalesce(x.rubrique, m.rubrique, 'liens') AS rubrique
    FROM tuile x LEFT JOIN module m ON m.code = x.module
   WHERE x.zone = 'accueil'
), intacte AS (
  SELECT commune_id FROM g WHERE rubrique = 'demarches' AND NOT ajoutee GROUP BY commune_id
  HAVING array_agg(module ORDER BY ordre) = ARRAY['mel', 'bienvenue', 'urbanisme', 'documents', 'services']
), c AS (
  SELECT g.*, coalesce(min(ordre) FILTER (WHERE NOT ajoutee) OVER (PARTITION BY commune_id, rubrique), ordre) AS place,
         coalesce(module = 'documents' AND commune_id IN (SELECT commune_id FROM intacte), false) AS recule
    FROM g
), r AS (
  SELECT id, row_number() OVER (PARTITION BY commune_id ORDER BY place, ajoutee, recule AND rubrique = 'demarches', ordre) AS rang FROM c
)
UPDATE tuile t SET ordre = r.rang FROM r WHERE r.id = t.id;
