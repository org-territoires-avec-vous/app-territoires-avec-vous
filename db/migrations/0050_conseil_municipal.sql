-- =====================================================================
-- T32 — Conseil municipal : trombinoscope et commissions (décision 0070).
--
-- Comme l’onglet « Les élus » de MAT, mais en données : chaque mairie tient
-- la liste de ses élus (prénom, nom, fonction, délégation, photo) et de ses
-- commissions et représentations. La liste de départ est reprise du
-- Répertoire national des élus (commune_fiche.elus, préremplissage T10), sur
-- demande de la mairie ; rien n’est publié sans elle.
--
-- Écarts avec MAT (décision 0070) : ni âge, ni profession, ni nombre de
-- mandats, ni hameau ; une photo n’est acceptée que si la mairie déclare
-- avoir l’accord de l’élu (contrainte en base, comme l’engagement
-- d’accessibilité de la vidéo, migration 0020).
-- =====================================================================

CREATE TABLE conseil_elu (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  prenom        text NOT NULL CHECK (length(btrim(prenom)) BETWEEN 1 AND 80),
  nom           text NOT NULL CHECK (length(btrim(nom)) BETWEEN 1 AND 80),
  -- « Maire », « 1ʳᵉ adjointe », « Conseiller délégué »… tel que la mairie l’écrit.
  fonction      text NOT NULL CHECK (length(btrim(fonction)) BETWEEN 1 AND 80),
  delegation    text CHECK (length(btrim(delegation)) BETWEEN 1 AND 200),
  -- Deux fichiers, comme MAT (ADR-0041) : la vignette carrée pour la grille,
  -- le portrait pour la fiche seule. Tous deux ou aucun.
  photo_media    uuid,
  vignette_media uuid,
  photo_accord   boolean NOT NULL DEFAULT false,
  source        text NOT NULL CHECK (source IN ('rne', 'mairie')),
  cree_le       timestamptz NOT NULL DEFAULT now(),
  maj_le        timestamptz NOT NULL DEFAULT now(),
  CHECK ((photo_media IS NULL) = (vignette_media IS NULL)),
  CONSTRAINT conseil_elu_photo_accord CHECK (photo_media IS NULL OR photo_accord),
  UNIQUE (id, commune_id),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id),
  FOREIGN KEY (photo_media, commune_id) REFERENCES media (id, commune_id),
  FOREIGN KEY (vignette_media, commune_id) REFERENCES media (id, commune_id)
);
CREATE INDEX ON conseil_elu (commune_id);

-- Commission municipale ou représentation dans un organisme extérieur (SIVU,
-- syndicat, CNAS…) : MAT les range ensemble, sous « Commissions et représentations ».
CREATE TABLE conseil_commission (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  nom           text NOT NULL CHECK (length(btrim(nom)) BETWEEN 1 AND 150),
  cree_le       timestamptz NOT NULL DEFAULT now(),
  maj_le        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, commune_id),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
CREATE INDEX ON conseil_commission (commune_id);

-- Un élu dans une commission, avec son rôle (les rôles de MAT). Un élu retiré
-- ou une commission supprimée emporte ses lignes.
CREATE TABLE conseil_membre (
  commission_id uuid NOT NULL,
  elu_id        uuid NOT NULL,
  territoire_id uuid NOT NULL REFERENCES territoire,
  commune_id    uuid NOT NULL,
  role          text NOT NULL CHECK (role IN ('president', 'titulaire', 'suppleant', 'delegue', 'referent', 'membre')),
  PRIMARY KEY (commission_id, elu_id),
  FOREIGN KEY (commission_id, commune_id) REFERENCES conseil_commission (id, commune_id) ON DELETE CASCADE,
  FOREIGN KEY (elu_id, commune_id) REFERENCES conseil_elu (id, commune_id) ON DELETE CASCADE,
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);

ALTER TABLE conseil_elu ENABLE ROW LEVEL SECURITY;
ALTER TABLE conseil_elu FORCE ROW LEVEL SECURITY;
ALTER TABLE conseil_commission ENABLE ROW LEVEL SECURITY;
ALTER TABLE conseil_commission FORCE ROW LEVEL SECURITY;
ALTER TABLE conseil_membre ENABLE ROW LEVEL SECURITY;
ALTER TABLE conseil_membre FORCE ROW LEVEL SECURITY;

-- La mairie (et l’intervention journalisée du territoire) lit et écrit ; l’habitant
-- lit le conseil de la commune de l’adresse, et rien d’autre.
CREATE POLICY admin_lire ON conseil_elu FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY admin_ecrire ON conseil_elu FOR ALL USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY public_lire ON conseil_elu FOR SELECT USING (app.public_voit(territoire_id, commune_id));
CREATE POLICY admin_lire ON conseil_commission FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY admin_ecrire ON conseil_commission FOR ALL USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY public_lire ON conseil_commission FOR SELECT USING (app.public_voit(territoire_id, commune_id));
CREATE POLICY admin_lire ON conseil_membre FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY admin_ecrire ON conseil_membre FOR ALL USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id));
CREATE POLICY public_lire ON conseil_membre FOR SELECT USING (app.public_voit(territoire_id, commune_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON conseil_elu, conseil_commission, conseil_membre TO tav_app;

-- Écran « Conseil municipal » : il existe dans toutes les communes (ouvert depuis
-- « Contacter la mairie », comme dans MAT, et au plan du site) ; la mairie peut
-- aussi en faire une tuile de son accueil.
INSERT INTO module (code, libelle, phase, par_defaut, ancre, rubrique, sous_titre, icone, teinte)
VALUES ('conseil', 'Conseil municipal', 1, false, 'conseil', 'contacts', 'Vos élus', '🏛️', '#e0e7ff')
ON CONFLICT (code) DO NOTHING;
