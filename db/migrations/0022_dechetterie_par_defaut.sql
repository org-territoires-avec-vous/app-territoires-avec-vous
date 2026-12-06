-- =====================================================================
-- Déchetterie par défaut de la commune (décision 0047) : choisie par la
-- mairie parmi celles du territoire ; l’habitant peut en choisir une autre
-- sur son téléphone. FK composite : la RLS ne laisse pas viser la
-- déchetterie d’un autre territoire. Une déchetterie supprimée remet le
-- choix à « la plus proche de la mairie ».
-- =====================================================================
ALTER TABLE commune_preference
  ADD COLUMN dechetterie_defaut uuid,
  ADD CONSTRAINT commune_preference_dechetterie_fk
    FOREIGN KEY (dechetterie_defaut, territoire_id) REFERENCES dechetterie (id, territoire_id) ON DELETE SET NULL (dechetterie_defaut);
