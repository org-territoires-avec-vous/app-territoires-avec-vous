-- =====================================================================
-- Contrat de sous-traitance (article 28 du RGPD) accepté dans la console par
-- la mairie (décision 0095 ; demande du porteur, 30 décembre 2026).
--
-- Une ligne = une preuve : qui, en quelle qualité, quand, et le TEXTE EXACT
-- accepté, avec son empreinte. L’application peut écrire et lire, jamais
-- modifier ni supprimer (aucun droit UPDATE ni DELETE, aucune politique).
-- Seule la mairie accepte : l’intercommunalité lit, elle ne signe pas à sa place.
-- =====================================================================
CREATE TABLE contrat_accepte (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id  uuid NOT NULL REFERENCES territoire,
  commune_id     uuid NOT NULL,
  version        text NOT NULL CHECK (length(version) BETWEEN 1 AND 20),
  projet         boolean NOT NULL,           -- texte pas encore validé : ne vaut que pour l’essai
  exploitant     text NOT NULL,              -- le cocontractant : un autre exploitant = une autre acceptation
  texte          text NOT NULL,
  empreinte      text NOT NULL CHECK (empreinte = encode(sha256(convert_to(texte, 'UTF8')), 'hex')),
  nom            text NOT NULL CHECK (length(btrim(nom)) BETWEEN 2 AND 200),
  qualite        text NOT NULL CHECK (qualite IN ('maire', 'adjoint', 'autre')),
  habilitation   text CHECK (length(btrim(habilitation)) BETWEEN 3 AND 300),
  email          text NOT NULL,
  utilisateur_id uuid NOT NULL REFERENCES utilisateur,
  accepte_le     timestamptz NOT NULL DEFAULT now(),
  -- Le maire engage la commune ; toute autre personne dit ce qui l’y autorise.
  CHECK (qualite = 'maire' OR habilitation IS NOT NULL),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id),
  UNIQUE (commune_id, version, projet, exploitant)
);
ALTER TABLE contrat_accepte ENABLE ROW LEVEL SECURITY;
ALTER TABLE contrat_accepte FORCE ROW LEVEL SECURITY;
CREATE POLICY lire ON contrat_accepte FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY accepter ON contrat_accepte FOR INSERT
  WITH CHECK (app.role() IN ('admin_commune', 'super_admin') AND app.peut_ecrire(territoire_id, commune_id));
GRANT SELECT, INSERT ON contrat_accepte TO tav_app;

-- Étape du parcours d’arrivée.
ALTER TABLE arrivee_etape DROP CONSTRAINT arrivee_etape_etape_check;
ALTER TABLE arrivee_etape ADD CONSTRAINT arrivee_etape_etape_check
  CHECK (etape IN ('contrat', 'identite', 'adresse', 'admins', 'fiche', 'salles_services', 'documents', 'faq', 'signalements', 'tuiles'));
