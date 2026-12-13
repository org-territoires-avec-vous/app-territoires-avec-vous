-- Vérification d’une base restaurée (T21, décision 0059). Lancé par le
-- propriétaire (tav_migrator) juste après pg_restore :
--   psql "$DATABASE_MIGRATOR_URL" -v ON_ERROR_STOP=1 -v migrations=<nombre de fichiers> -f scripts/verifier-restauration.sql
-- Une restauration « réussie » qui aurait perdu les droits, la RLS ou des
-- migrations démarrerait quand même : chaque point est vérifié, pas supposé.
\set QUIET on
\o /dev/null
SELECT set_config('verif.migrations', :'migrations', false);
-- RLS forcée : même le propriétaire ne lit qu’avec un contexte (super-admin : tout le cloisonnement).
SELECT set_config('app.role', 'super_admin', false);
\o

DO $$
DECLARE n int; attendu int := current_setting('verif.migrations')::int; env text;
BEGIN
  -- 1. Aucune migration perdue : la base restaurée est au niveau du dépôt.
  SELECT count(*) INTO n FROM migration.appliquee;
  IF n <> attendu THEN
    RAISE EXCEPTION 'migrations : % appliquées dans la sauvegarde, % dans le dépôt', n, attendu;
  END IF;

  -- 2. RLS : aucune table où elle serait activée sans être forcée (ou l’inverse).
  SELECT count(*) INTO n FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
   WHERE c.relkind = 'r' AND s.nspname = 'public' AND c.relrowsecurity <> c.relforcerowsecurity;
  IF n > 0 THEN RAISE EXCEPTION 'RLS : % table(s) activée(s) sans être forcée(s)', n; END IF;
  SELECT count(*) INTO n FROM pg_policies WHERE schemaname = 'public';
  IF n = 0 THEN RAISE EXCEPTION 'RLS : aucune politique restaurée'; END IF;

  -- 3. Rôle applicatif : présent, sans BYPASSRLS, propriétaire de rien, et ses droits restaurés.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tav_app' AND NOT rolbypassrls) THEN
    RAISE EXCEPTION 'tav_app absent ou avec BYPASSRLS';
  END IF;
  SELECT count(*) INTO n FROM pg_tables WHERE tableowner = 'tav_app';
  IF n > 0 THEN RAISE EXCEPTION 'tav_app propriétaire de % table(s)', n; END IF;
  IF NOT has_table_privilege('tav_app', 'public.commune', 'SELECT') THEN
    RAISE EXCEPTION 'droits de tav_app perdus (SELECT sur commune)';
  END IF;
  IF NOT has_function_privilege('tav_app', 'app.environnement()', 'EXECUTE') THEN
    RAISE EXCEPTION 'droits de tav_app perdus (fonctions d’entrée)';
  END IF;

  -- 4. Contenu : au moins un territoire et une commune (les adresses sont comptées plus bas).
  SELECT count(*) INTO n FROM territoire;
  IF n = 0 THEN RAISE EXCEPTION 'aucun territoire restauré'; END IF;
  SELECT count(*) INTO n FROM commune;
  IF n = 0 THEN RAISE EXCEPTION 'aucune commune restaurée'; END IF;

  -- 5. Recette : rien que du fictif (la base le refuse à l’écriture ; on le relit).
  env := app.environnement();
  IF env = 'recette' AND (EXISTS (SELECT 1 FROM territoire WHERE NOT fictif)
                       OR EXISTS (SELECT 1 FROM commune WHERE NOT fictive)) THEN
    RAISE EXCEPTION 'recette : donnée non fictive dans la sauvegarde';
  END IF;
END $$;

\set QUIET off
\echo 'Restauration vérifiée :'
SELECT app.environnement() AS environnement,
       (SELECT count(*) FROM migration.appliquee) AS migrations,
       (SELECT count(*) FROM territoire) AS territoires,
       (SELECT count(*) FROM commune WHERE statut <> 'importee') AS communes_ouvertes,
       (SELECT count(*) FROM domaine WHERE commune_id IS NOT NULL) AS adresses_communes,
       (SELECT count(*) FROM publication) AS publications,
       (SELECT count(*) FROM signalement) AS signalements,
       (SELECT count(*) FROM utilisateur) AS utilisateurs;
