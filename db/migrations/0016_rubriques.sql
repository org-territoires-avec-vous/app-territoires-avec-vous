-- =====================================================================
-- Accueil par rubriques (décision 0033, modèle MAT) : chaque module du
-- référentiel appartient à une rubrique thématique et porte un sous-titre
-- court. Rien de propre à une commune : le référentiel est le même partout.
-- Une tuile externe (sans module) va dans « Liens utiles ».
-- =====================================================================
ALTER TABLE module
  ADD COLUMN rubrique text CHECK (rubrique IN ('demarches', 'actualite', 'participer', 'pratique')),
  ADD COLUMN sous_titre text CHECK (char_length(sous_titre) <= 40);

UPDATE module m SET rubrique = v.rubrique, sous_titre = v.sous_titre
  FROM (VALUES
    ('mel', 'demarches', 'Vos démarches'),
    ('mairie', 'demarches', 'Horaires, contacts'),
    ('urbanisme', 'demarches', 'Zonage du PLU'),
    ('actualites', 'actualite', 'Infos de la mairie'),
    ('agenda', 'actualite', 'Manifestations'),
    ('participer', 'participer', 'Idées, sondages'),
    ('signaler', 'participer', 'Voirie, propreté…'),
    ('meteo', 'pratique', 'Vigilance, crues, eau'),
    ('dechets', 'pratique', 'Déchetteries')
  ) AS v(code, rubrique, sous_titre)
 WHERE m.code = v.code;
