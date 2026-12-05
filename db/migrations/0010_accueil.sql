-- =====================================================================
-- T12 — Accueil 3 × 3 (BF-26, BF-16).
-- La grille par défaut est celle du référentiel `module` (par_defaut, ordre) :
-- identique dans toutes les communes, sans ligne `tuile` à créer. Une commune
-- qui réordonne, masque ou ajoute une tuile reçoit ses propres lignes `tuile`.
-- =====================================================================
ALTER TABLE module
  ADD COLUMN ordre_defaut smallint,
  ADD COLUMN icone text,
  ADD COLUMN ancre text CHECK (ancre ~ '^[a-z-]+$');

INSERT INTO module (code, libelle, phase, par_defaut, ordre_defaut, icone, ancre) VALUES
  ('actualites', 'Actualités', 1, true, 1, '📰', 'actualites'),
  ('agenda', 'Agenda', 1, true, 2, '📅', 'agenda'),
  ('signaler', 'Signaler', 1, true, 3, '📍', 'signaler'),
  ('mel', 'MEL', 1, true, 4, '💬', 'mel'),
  ('participer', 'Je participe', 1, true, 5, '🗳️', 'participer'),
  ('mairie', 'Ma mairie', 1, true, 6, '🏛️', 'mairie'),
  ('meteo', 'Météo et alertes', 1, true, 7, '🌦️', 'meteo'),
  ('dechets', 'Déchets', 1, true, 8, '♻️', 'dechets'),
  ('urbanisme', 'Urbanisme', 1, true, 9, '🏠', 'urbanisme')
ON CONFLICT (code) DO NOTHING;
