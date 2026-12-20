-- =====================================================================
-- Catégories de MEL (décision 0065, demande du porteur du 13 décembre 2026).
-- Les questions communes (FAQ de la plateforme, modèles du territoire) se
-- parcourent par catégorie, comme l’arbre de MAT. Liste fermée, reprise de MAT
-- (lib/mel-categories.js, même liste) ; une entrée sans catégorie répond
-- toujours aux questions, elle n’est simplement pas rangée.
-- =====================================================================

ALTER TABLE faq_entree ADD COLUMN categorie text CHECK (categorie IN (
  'urbanisme', 'urbanisme_demarches', 'enfance', 'administratif', 'dechets', 'numerique', 'divers'));
ALTER TABLE faq_entree ADD COLUMN icone text CHECK (char_length(icone) BETWEEN 1 AND 16);

SELECT set_config('app.role', 'super_admin', true);

-- FAQ de la plateforme (migrations 0012 et 0035).
UPDATE faq_entree f SET categorie = v.categorie, icone = v.icone
  FROM (VALUES
    ('Qu’est-ce que la CNIL ?', 'administratif', '🛡️'),
    ('Comment faire ma carte d’identité ?', 'administratif', '🪪'),
    ('Comment faire mon passeport ?', 'administratif', '🛂'),
    ('Comment obtenir un acte d’état civil ?', 'administratif', '📜'),
    ('Comment voter par procuration ?', 'administratif', '✉️'),
    ('Comment m’inscrire sur les listes électorales ?', 'administratif', '🗳️'),
    ('Comment me faire recenser à 16 ans ?', 'administratif', '🎖️'),
    ('Comment se pacser ?', 'administratif', '💑'),
    ('Comment déclarer mon changement d’adresse ?', 'administratif', '🏠'),
    ('Quel formulaire pour une déclaration préalable ou un permis de construire ?', 'urbanisme_demarches', '📄'),
    ('Comment ouvrir les compteurs d’eau, d’électricité et de gaz ?', 'urbanisme_demarches', '💡'),
    ('Faut-il une autorisation pour une clôture ?', 'urbanisme', '🔲'),
    ('Faut-il une autorisation pour un abri de jardin ?', 'urbanisme', '🌿'),
    ('Faut-il une autorisation pour une piscine ?', 'urbanisme', '🏊'),
    ('Faut-il une autorisation pour agrandir ma maison ?', 'urbanisme', '📐'),
    ('Puis-je avoir des poules ou des ruches ?', 'urbanisme', '🐔'),
    ('Comment financer les travaux de raccordement à la fibre ?', 'numerique', '💶')
  ) AS v (question, categorie, icone)
 WHERE f.territoire_id IS NULL AND f.commune_id IS NULL AND f.question = v.question;

-- Modèles déjà ajoutés à un territoire (décision 0060) : même rangement que
-- data/mel-modeles.json.
UPDATE faq_entree f SET categorie = v.categorie, icone = v.icone
  FROM (VALUES
    ('bruit-loiret', 'divers', '🔊'),
    ('fibre-loiret', 'numerique', '🌐'),
    ('dechetteries-cctvl', 'dechets', '♻️'),
    ('spanc-cctvl', 'urbanisme_demarches', '🚰'),
    ('opah-cctvl', 'urbanisme_demarches', '🏡'),
    ('laep-cctvl', 'enfance', '🤱')
  ) AS v (modele, categorie, icone)
 WHERE f.modele = v.modele AND f.categorie IS NULL;
