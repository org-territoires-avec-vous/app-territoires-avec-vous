-- « Mon village en 3D » (décision 0049) : la vue « territoire » de MAT nomme
-- TOUTES les communes de l’intercommunalité, servies ou non (MAT écrivait les
-- 25 noms en dur ; ici ils viennent de la base). Le contexte « public » d’une
-- commune ne voit pas les autres : cette fonction d’entrée lit le strict
-- nécessaire — nom et point de la mairie —, dans le territoire de l’adresse.
CREATE FUNCTION app.communes_du_territoire_carte()
RETURNS TABLE (nom text, latitude float8, longitude float8)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.nom, c.latitude::float8, c.longitude::float8
    FROM commune c
   WHERE app.role() = 'public' AND app.commune() IS NOT NULL
     AND c.territoire_id = app.territoire()
   ORDER BY c.nom
$$;
REVOKE EXECUTE ON FUNCTION app.communes_du_territoire_carte() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.communes_du_territoire_carte() TO tav_app;
