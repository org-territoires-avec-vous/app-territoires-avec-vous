-- Carburants et Bus et trains ont leur carte dans « L’essentiel » de l’accueil
-- (décision 0031) : comme la météo et les déchets (0020), ils ne sont ni une
-- tuile par défaut, ni proposés à l’ajout (demande du porteur, 19 décembre
-- 2026). L’écran reste ouvert depuis la carte et le plan du site.
UPDATE module SET par_defaut = false, ajoutable = false, ordre_defaut = NULL WHERE code IN ('carburants', 'transports');

-- Les grilles déjà enregistrées les perdent aussi : sinon la mairie les voit
-- encore dans sa liste, et l’habitant deux fois sur l’accueil.
SELECT set_config('app.role', 'super_admin', true);
DELETE FROM tuile WHERE module IN ('carburants', 'transports');
