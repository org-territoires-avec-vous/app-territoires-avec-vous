-- La consommation de Mistral se lit dans la console du super-admin (onglet
-- Supervision, « Budget de l’IA »). La table créée en 0012 n’avait reçu aucun
-- droit pour tav_app (créée après le GRANT global de 0002) : la route
-- GET /api/admin/plateforme/mel/consommation répondait 500 depuis l’origine,
-- sans que rien ne l’appelle. Lecture seule : l’écriture passe par
-- app.mel_consommer() ; la politique super_lire limite la lecture au super-admin.
GRANT SELECT ON mel_consommation TO tav_app;
