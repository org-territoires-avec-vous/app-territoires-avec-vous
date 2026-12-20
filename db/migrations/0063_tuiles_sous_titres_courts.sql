-- Accueil (porteur, 20 décembre 2026) : tuiles à la hauteur de celles de MAT
-- (gabarits/coquille.html, .tuile). Les sous-titres qui passaient sur deux
-- lignes et allongeaient leur tuile sont raccourcis ou retirés.
UPDATE module SET sous_titre = 'De la mairie' WHERE code = 'actualites' AND sous_titre = 'Infos de la mairie';
UPDATE module SET sous_titre = NULL WHERE code = 'marches' AND sous_titre = 'Aujourd’hui, demain…';
UPDATE module SET sous_titre = 'Autour de nous' WHERE code = 'sorties' AND sous_titre = 'Sorties autour de nous';
UPDATE module SET sous_titre = NULL WHERE code = 'services' AND sous_titre = 'Petite enfance, emploi…';
