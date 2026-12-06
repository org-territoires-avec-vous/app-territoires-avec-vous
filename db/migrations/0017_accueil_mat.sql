-- =====================================================================
-- Accueil à l’identique de MAT (décision 0033, compléments du porteur) :
--   • référentiel : les tuiles et rubriques de MAT, leurs icônes et la teinte
--     de leur pastille ; météo, déchets et mairie quittent la grille (déjà dans
--     l’entête) ; « Je participe » devient « Vos idées » et « Sondage citoyen » ;
--   • compteur d’installations de l’application, par commune (affiché dans
--     l’entête, comme dans MAT) : un appareil compte une fois (côté navigateur),
--     le compteur n’enregistre aucune donnée sur l’habitant.
-- =====================================================================
ALTER TABLE module DROP CONSTRAINT module_rubrique_check;
ALTER TABLE module ADD COLUMN teinte text CHECK (teinte ~ '^#[0-9a-f]{6}$');

INSERT INTO module (code, libelle, phase, par_defaut, ancre) VALUES
  ('bienvenue', 'Je viens d’emménager', 1, true, 'bienvenue'),
  ('documents', 'Documents officiels', 1, true, 'documents'),
  ('idees', 'Vos idées', 1, true, 'idees'),
  ('sondages', 'Sondage citoyen', 1, true, 'sondages'),
  ('associations', 'Associations', 1, true, 'associations'),
  ('entreprises', 'Entreprises et services', 1, true, 'entreprises')
ON CONFLICT (code) DO NOTHING;

UPDATE module m SET par_defaut = v.par_defaut, ordre_defaut = v.ordre, rubrique = v.rubrique, libelle = v.libelle,
                    sous_titre = v.sous_titre, icone = v.icone, teinte = v.teinte
  FROM (VALUES
    ('mel',          true,  1,  'demarches',  'MEL',                     'Vos démarches',     '👩‍💼', '#fde68a'),
    ('bienvenue',    true,  2,  'demarches',  'Je viens d’emménager',    'Guide d’arrivée',   '📦', '#fef3c7'),
    ('urbanisme',    true,  3,  'demarches',  'Mon village',             'Zonage du PLU',     '🏘️', '#dbeafe'),
    ('documents',    true,  4,  'demarches',  'Documents officiels',     'Bulletins, CR…',    '📁', '#dcfce7'),
    ('actualites',   true,  5,  'actualite',  'Actualités',              'Infos de la mairie', '🔔', '#dbeafe'),
    ('agenda',       true,  6,  'actualite',  'Agenda',                  'Manifestations',    '📅', '#fef3c7'),
    ('idees',        true,  7,  'participer', 'Vos idées',               'Boîte à idées',     '💡', '#fef9c3'),
    ('sondages',     true,  8,  'participer', 'Sondage citoyen',         NULL,                '📊', '#ecfdf5'),
    ('signaler',     true,  9,  'contacts',   'Signalement',             'Voirie, déchets…',  '🚨', '#fee2e2'),
    ('mairie',       true,  10, 'contacts',   'Contacter la mairie',     'Horaires, contacts', '🏛️', '#e0e7ff'),
    ('associations', true,  11, 'annuaires',  'Associations',            'Vie associative',   '🤝', '#dcfce7'),
    ('entreprises',  true,  12, 'annuaires',  'Entreprises et services', NULL,                '🛠️', '#dbeafe'),
    ('participer',   false, NULL, 'participer', 'Je participe',          'Idées, sondages',   '🗳️', '#fef9c3'),
    ('meteo',        false, NULL, NULL,        'Météo et alertes',        'Vigilance, crues, eau', '🌦️', '#e0f2fe'),
    ('dechets',      false, NULL, NULL,        'Déchets',                 'Déchetteries',      '♻️', '#dcfce7')
  ) AS v(code, par_defaut, ordre, rubrique, libelle, sous_titre, icone, teinte)
 WHERE m.code = v.code;

ALTER TABLE module ADD CONSTRAINT module_rubrique_check
  CHECK (rubrique IN ('demarches', 'actualite', 'participer', 'contacts', 'annuaires'));

CREATE TABLE commune_installation (
  commune_id    uuid PRIMARY KEY,
  territoire_id uuid NOT NULL REFERENCES territoire,
  nombre        integer NOT NULL DEFAULT 0 CHECK (nombre >= 0),
  maj_le        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (commune_id, territoire_id) REFERENCES commune (id, territoire_id)
);
ALTER TABLE commune_installation ENABLE ROW LEVEL SECURITY;
ALTER TABLE commune_installation FORCE ROW LEVEL SECURITY;
CREATE POLICY lire ON commune_installation FOR SELECT USING (app.peut_lire(territoire_id, commune_id));
CREATE POLICY public_lire ON commune_installation FOR SELECT USING (app.public_voit(territoire_id, commune_id));
CREATE POLICY ecrire ON commune_installation FOR ALL USING (app.peut_ecrire(territoire_id, commune_id)) WITH CHECK (app.peut_ecrire(territoire_id, commune_id));
DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON commune_installation FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- Une installation de plus pour la commune du contexte (habitant, rôle public).
CREATE FUNCTION app.compter_installation()
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO commune_installation AS i (commune_id, territoire_id, nombre)
  SELECT c.id, c.territoire_id, 1 FROM commune c
   WHERE c.id = app.commune() AND c.territoire_id = app.territoire() AND app.role() = 'public'
  ON CONFLICT (commune_id) DO UPDATE SET nombre = i.nombre + 1, maj_le = now()
  RETURNING nombre
$$;
REVOKE EXECUTE ON FUNCTION app.compter_installation() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.compter_installation() TO tav_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON commune_installation TO tav_app;
