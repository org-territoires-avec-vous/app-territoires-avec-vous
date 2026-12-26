-- Photo facultative d’un objet trouvé (décision 0091, révisée à la demande du
-- porteur, 26 décembre 2026). Un média public de la commune (FK composite).
-- Un objet rendu n’a plus de photo : elle n’a plus de raison d’être publiée.
ALTER TABLE objet_trouve
  ADD COLUMN photo_media uuid,
  ADD FOREIGN KEY (photo_media, commune_id) REFERENCES media (id, commune_id),
  ADD CONSTRAINT objet_trouve_photo_rendu CHECK (photo_media IS NULL OR NOT rendu);
CREATE UNIQUE INDEX ON objet_trouve (photo_media) WHERE photo_media IS NOT NULL;
