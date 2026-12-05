-- =====================================================================
-- T09 — Palette fermée des communes (décision 0011, BF-20).
-- Valeurs identiques à lib/palette.js (vérifié par tests/db/identite.test.js) ;
-- leur contraste AA, en clair et en sombre, est vérifié par tests/palette.test.js.
-- Aucune saisie libre : commune_identite.palette référence cette table.
-- =====================================================================
INSERT INTO palette_couleur (code, libelle, jetons) VALUES
  ('bleu', 'Bleu', '{"principale":"#1d4ed8","sur_principale":"#ffffff","texte":"#1d4ed8","fond":"#ffffff","sombre":{"principale":"#93c5fd","sur_principale":"#121212","texte":"#93c5fd","fond":"#121212"}}'),
  ('ciel', 'Bleu ciel', '{"principale":"#0369a1","sur_principale":"#ffffff","texte":"#0369a1","fond":"#ffffff","sombre":{"principale":"#7dd3fc","sur_principale":"#121212","texte":"#7dd3fc","fond":"#121212"}}'),
  ('sarcelle', 'Bleu-vert', '{"principale":"#0f766e","sur_principale":"#ffffff","texte":"#0f766e","fond":"#ffffff","sombre":{"principale":"#5eead4","sur_principale":"#121212","texte":"#5eead4","fond":"#121212"}}'),
  ('vert', 'Vert', '{"principale":"#047857","sur_principale":"#ffffff","texte":"#047857","fond":"#ffffff","sombre":{"principale":"#6ee7b7","sur_principale":"#121212","texte":"#6ee7b7","fond":"#121212"}}'),
  ('olive', 'Vert olive', '{"principale":"#4d7c0f","sur_principale":"#ffffff","texte":"#4d7c0f","fond":"#ffffff","sombre":{"principale":"#bef264","sur_principale":"#121212","texte":"#bef264","fond":"#121212"}}'),
  ('brun', 'Brun', '{"principale":"#92400e","sur_principale":"#ffffff","texte":"#92400e","fond":"#ffffff","sombre":{"principale":"#fcd34d","sur_principale":"#121212","texte":"#fcd34d","fond":"#121212"}}'),
  ('orange', 'Orange brûlé', '{"principale":"#c2410c","sur_principale":"#ffffff","texte":"#c2410c","fond":"#ffffff","sombre":{"principale":"#fdba74","sur_principale":"#121212","texte":"#fdba74","fond":"#121212"}}'),
  ('rouge', 'Rouge', '{"principale":"#b91c1c","sur_principale":"#ffffff","texte":"#b91c1c","fond":"#ffffff","sombre":{"principale":"#fca5a5","sur_principale":"#121212","texte":"#fca5a5","fond":"#121212"}}'),
  ('bordeaux', 'Bordeaux', '{"principale":"#9f1239","sur_principale":"#ffffff","texte":"#9f1239","fond":"#ffffff","sombre":{"principale":"#fda4af","sur_principale":"#121212","texte":"#fda4af","fond":"#121212"}}'),
  ('prune', 'Prune', '{"principale":"#86198f","sur_principale":"#ffffff","texte":"#86198f","fond":"#ffffff","sombre":{"principale":"#f0abfc","sur_principale":"#121212","texte":"#f0abfc","fond":"#121212"}}'),
  ('violet', 'Violet', '{"principale":"#6d28d9","sur_principale":"#ffffff","texte":"#6d28d9","fond":"#ffffff","sombre":{"principale":"#c4b5fd","sur_principale":"#121212","texte":"#c4b5fd","fond":"#121212"}}'),
  ('ardoise', 'Ardoise', '{"principale":"#334155","sur_principale":"#ffffff","texte":"#334155","fond":"#ffffff","sombre":{"principale":"#cbd5e1","sur_principale":"#121212","texte":"#cbd5e1","fond":"#121212"}}');
