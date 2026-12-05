-- Rôles de la CI et du développement local (docs/schema.sql §0, décision 0003).
-- En production, l’exploitant les crée avec des mots de passe hors dépôt.
-- Les mots de passe sont passés par psql (-v), jamais écrits ici.
SELECT format('CREATE ROLE tav_migrator LOGIN PASSWORD %L', :'mdp_migrator')
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tav_migrator') \gexec
SELECT format('CREATE ROLE tav_app LOGIN NOBYPASSRLS PASSWORD %L', :'mdp_app')
  WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tav_app') \gexec
SELECT format('ALTER DATABASE %I OWNER TO tav_migrator', current_database()) \gexec
