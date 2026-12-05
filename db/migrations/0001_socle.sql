-- Socle : schéma des fonctions de contexte (docs/schema.sql §1, décision 0003).
-- Les tables, rôles et politiques arrivent avec T03, après les tests de T02.
CREATE SCHEMA IF NOT EXISTS app;
COMMENT ON SCHEMA app IS 'Fonctions de contexte de sécurité (RLS) — Territoires Avec Vous';
