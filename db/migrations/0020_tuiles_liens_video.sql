-- Accueil et actualités au format de MAT (décision 0041).

-- 1. Modules déjà présents ailleurs sur l’accueil (cartes « L’essentiel »,
-- écran « Je participe » qui doublonne Idées + Sondages) : ne se proposent pas
-- dans « Ajouter une tuile ». Ils restent dans le référentiel.
ALTER TABLE module ADD COLUMN ajoutable boolean NOT NULL DEFAULT true;
UPDATE module SET ajoutable = false WHERE code IN ('meteo', 'dechets', 'participer');

-- 2. Lien externe : icône choisie (pictogramme) ou logo envoyé (image publique
-- de la commune). FK composite : le logo appartient à la commune de la tuile.
ALTER TABLE tuile ADD COLUMN image_media uuid;
ALTER TABLE tuile ADD CONSTRAINT tuile_image_media_fk FOREIGN KEY (image_media, commune_id) REFERENCES media (id, commune_id);
ALTER TABLE tuile ADD CONSTRAINT tuile_image_lien CHECK (image_media IS NULL OR url IS NOT NULL);

-- 3. Une courte vidéo par actualité, comme MAT. L’engagement d’accessibilité
-- (sous-titres incrustés, l’essentiel dit à l’oral) est exigé par la base :
-- pas de vidéo sans lui (RGAA 4.1 à 4.13).
ALTER TABLE publication ADD COLUMN video_media uuid;
ALTER TABLE publication ADD COLUMN video_accessible boolean NOT NULL DEFAULT false;
-- Vidéo dans le fil d’une commune seulement : FK composite sur la commune
-- (une publication du territoire n’a pas de commune, donc pas de vidéo).
ALTER TABLE publication ADD CONSTRAINT publication_video_fk FOREIGN KEY (video_media, commune_id) REFERENCES media (id, commune_id);
ALTER TABLE publication ADD CONSTRAINT publication_video_commune CHECK (video_media IS NULL OR commune_id IS NOT NULL);
ALTER TABLE publication ADD CONSTRAINT publication_video_engagement CHECK (video_media IS NULL OR video_accessible);
