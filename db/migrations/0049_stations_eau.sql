-- =====================================================================
-- Stations de la carte « 💧 Eau » (décision 0069) : cours d’eau
-- (station hydrométrique) et nappe (piézomètre, code BSS). NULL = choix
-- automatique (la plus proche de la mairie avec des relevés récents) ;
-- 'aucune' = la ligne n’est pas affichée. Codes nationaux (Hub’Eau) :
-- aucune FK, seul leur format est contrôlé. La table est déjà sous RLS
-- (une commune ne lit ni n’écrit que sa préférence).
-- =====================================================================
ALTER TABLE commune_preference
  ADD COLUMN station_hydro text
    CONSTRAINT commune_preference_station_hydro_format CHECK (station_hydro = 'aucune' OR station_hydro ~ '^[A-Z0-9]{8,12}$'),
  ADD COLUMN station_nappe text
    CONSTRAINT commune_preference_station_nappe_format CHECK (station_nappe = 'aucune' OR station_nappe ~ '^[0-9A-Z][0-9A-Z/._-]{5,29}$');
