-- Accueil (porteur, 19 décembre 2026) : la tuile « Contacter la mairie » perd
-- son sous-titre « Horaires, contacts », qui la faisait passer sur trois lignes
-- et dépasser les autres tuiles. Toutes les tuiles ont désormais la même
-- hauteur (gabarits/coquille.html, .tuile).
UPDATE module SET sous_titre = NULL WHERE code = 'mairie' AND sous_titre = 'Horaires, contacts';
