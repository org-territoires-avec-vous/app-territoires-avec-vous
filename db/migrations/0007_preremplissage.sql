-- =====================================================================
-- T10 — Fiche commune préremplie (BF-13, BF-30, BF-60).
--
-- provenance : pour chaque champ prérempli, sa source, la date de lecture et
--   son état : 'a_verifier' jusqu’à validation par la mairie, puis 'verifiee'.
--   Un champ vérifié n’est plus jamais écrasé par un préremplissage.
-- sources : le dernier rapport du préremplissage, source par source
--   ('ok', 'vide', 'indisponible', 'non_configuree') : la console nomme celles
--   qui ont manqué.
-- =====================================================================
ALTER TABLE commune_fiche
  ADD COLUMN provenance      jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN sources         jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN plu_zone_mairie text,
  ADD COLUMN prerempli_le    timestamptz;
