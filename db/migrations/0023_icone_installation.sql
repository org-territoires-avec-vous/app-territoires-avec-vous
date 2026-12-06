-- =====================================================================
-- Icône d’installation de la commune (décision 0048) : PNG carré 512 px,
-- fabriqué dans le navigateur à partir du logo (fond blanc, marge de
-- sécurité « maskable »). Média public de la commune, FK composite.
-- =====================================================================
ALTER TABLE commune_identite
  ADD COLUMN icone_media uuid,
  ADD CONSTRAINT commune_identite_icone_fk FOREIGN KEY (icone_media, commune_id) REFERENCES media (id, commune_id);
