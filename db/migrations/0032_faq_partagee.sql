-- =====================================================================
-- T28 — FAQ de MEL partagée, validée par l’intercommunalité (décision 0057).
--
-- Une mairie PROPOSE une de ses entrées au territoire ; l’intercommunalité la
-- VALIDE (texte relu, `{commune}` pour le nom) ou la REFUSE avec un motif.
-- Validée, elle devient une entrée du territoire (commune_id nul), qui répond
-- dans toute commune sans réponse propre (la plus locale gagne, décision 0008).
-- L’entrée locale n’est jamais désactivée d’office.
--
-- L’intercommunalité ne lit AUCUNE question d’habitant : chaque commune est
-- responsable de traitement de son journal MEL (RGPD).
-- =====================================================================

ALTER TABLE faq_entree DROP CONSTRAINT faq_entree_source_check;
ALTER TABLE faq_entree ADD CONSTRAINT faq_entree_source_check
  CHECK (source IN ('reprise_mat', 'arrivee', 'correction', 'saisie', 'service', 'partage'));
-- Cibles des clés étrangères composites de la proposition.
ALTER TABLE faq_entree ADD CONSTRAINT faq_entree_id_commune_key UNIQUE (id, commune_id);
ALTER TABLE faq_entree ADD CONSTRAINT faq_entree_id_territoire_key UNIQUE (id, territoire_id);

CREATE TABLE faq_proposition (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL,
  commune_id    uuid NOT NULL,
  faq_id        uuid NOT NULL,
  -- Le texte proposé, figé au moment de la proposition (l’entrée locale vit sa vie).
  question      text NOT NULL CHECK (length(btrim(question)) BETWEEN 1 AND 300),
  reponse       text NOT NULL CHECK (length(btrim(reponse)) BETWEEN 1 AND 2000),
  commentaire   text CHECK (length(commentaire) <= 500),
  statut        text NOT NULL DEFAULT 'proposee' CHECK (statut IN ('proposee', 'validee', 'refusee')),
  motif_refus   text CHECK (length(motif_refus) <= 500),
  entree_id     uuid,
  propose_par   uuid REFERENCES utilisateur,
  traite_par    uuid REFERENCES utilisateur,
  cree_le       timestamptz NOT NULL DEFAULT now(),
  traite_le     timestamptz,
  CHECK (statut <> 'refusee' OR length(btrim(motif_refus)) > 0),
  CHECK (statut <> 'validee' OR entree_id IS NOT NULL),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id),
  FOREIGN KEY (faq_id, commune_id) REFERENCES faq_entree (id, commune_id),
  FOREIGN KEY (entree_id, territoire_id) REFERENCES faq_entree (id, territoire_id)
);
-- Une seule proposition en attente par entrée.
CREATE UNIQUE INDEX faq_proposition_en_attente ON faq_proposition (faq_id) WHERE statut = 'proposee';
CREATE INDEX ON faq_proposition (territoire_id, statut);

ALTER TABLE faq_proposition ENABLE ROW LEVEL SECURITY;
ALTER TABLE faq_proposition FORCE ROW LEVEL SECURITY;
-- Lue par la mairie (les siennes) et par l’intercommunalité (son territoire).
CREATE POLICY admin_lire ON faq_proposition FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
-- Créée par la mairie seule, en attente.
CREATE POLICY commune_proposer ON faq_proposition FOR INSERT
  WITH CHECK (app.role() = 'admin_commune' AND app.peut_ecrire(territoire_id, commune_id) AND statut = 'proposee');
-- Traitée par l’intercommunalité seule.
CREATE POLICY territoire_traiter ON faq_proposition FOR UPDATE
  USING (app.role() = 'admin_territoire' AND app.peut_ecrire(territoire_id, NULL))
  WITH CHECK (app.role() = 'admin_territoire' AND app.peut_ecrire(territoire_id, NULL));
-- Le super-admin (exploitation, jeux d’essai) gère tout.
CREATE POLICY super_gerer ON faq_proposition FOR ALL
  USING (app.role() = 'super_admin') WITH CHECK (app.role() = 'super_admin');
GRANT SELECT, INSERT, UPDATE, DELETE ON faq_proposition TO tav_app;

-- Le journal des questions des habitants reste dans la commune : jamais lu
-- par l’intercommunalité, même quand elle intervient dans la commune.
CREATE POLICY pas_intercommunalite ON mel_question AS RESTRICTIVE FOR ALL
  USING (app.role() <> 'admin_territoire') WITH CHECK (app.role() <> 'admin_territoire');
