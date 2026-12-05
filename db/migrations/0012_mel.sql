-- =====================================================================
-- T18 — MEL multi-communes (BF-55 ; décisions 0008, 0027).
-- Ordre de réponse : FAQ commune → territoire → plateforme → arbre → cache →
-- Mistral. Les règles nationales de MAT (DIRECT_RULES) deviennent des entrées
-- de FAQ de la plateforme : des DONNÉES, plus du code. Questions gardées 30 jours.
-- =====================================================================

-- Mail de correction quotidien : une question n’y figure qu’une fois.
ALTER TABLE mel_question ADD COLUMN envoyee_le timestamptz;

-- Consommation de Mistral, par mois, pour toute la plateforme (le budget est
-- celui du super-admin). Séparée des questions : celles-ci sont purgées à
-- 30 jours, un mois en compte 31.
CREATE TABLE mel_consommation (
  mois          date PRIMARY KEY CHECK (mois = date_trunc('month', mois)),
  appels        integer NOT NULL DEFAULT 0,
  jetons_entree bigint NOT NULL DEFAULT 0,
  jetons_sortie bigint NOT NULL DEFAULT 0,
  cout_eur      numeric(12, 6) NOT NULL DEFAULT 0
);
ALTER TABLE mel_consommation ENABLE ROW LEVEL SECURITY;
ALTER TABLE mel_consommation FORCE ROW LEVEL SECURITY;
CREATE POLICY super_lire ON mel_consommation FOR SELECT USING (app.role() = 'super_admin');

DO $$
BEGIN
  EXECUTE format('CREATE POLICY fonctions_entree ON mel_consommation FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY fonctions_entree ON mel_question FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- La mairie lit la FAQ du territoire qui s’applique chez elle (lecture seule ;
-- sans cela, l’admin de la commune ne voyait que la sienne et celle de la plateforme).
CREATE POLICY lire_territoire ON faq_entree FOR SELECT
  USING (app.role() = 'admin_commune' AND commune_id IS NULL AND territoire_id = app.territoire());

-- Coût de Mistral du mois en cours (lu avant chaque appel : budget atteint ⇒
-- FAQ et arbre seulement).
CREATE FUNCTION app.mel_cout_du_mois()
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce((SELECT cout_eur FROM mel_consommation
                    WHERE mois = date_trunc('month', now() AT TIME ZONE 'Europe/Paris')::date), 0)
$$;

-- Ajout d’un appel au compteur du mois (le serveur seul l’appelle, après Mistral).
CREATE FUNCTION app.mel_consommer(p_entree integer, p_sortie integer, p_cout numeric)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO mel_consommation AS m (mois, appels, jetons_entree, jetons_sortie, cout_eur)
  VALUES (date_trunc('month', now() AT TIME ZONE 'Europe/Paris')::date, 1, greatest(p_entree, 0), greatest(p_sortie, 0), greatest(p_cout, 0))
  ON CONFLICT (mois) DO UPDATE SET appels = m.appels + 1,
    jetons_entree = m.jetons_entree + excluded.jetons_entree,
    jetons_sortie = m.jetons_sortie + excluded.jetons_sortie,
    cout_eur = m.cout_eur + excluded.cout_eur
$$;

-- Communes ayant des questions à mettre dans le mail de correction (avant
-- aujourd’hui, heure de Paris). Le contenu est lu ensuite dans le contexte
-- « systeme » de chaque commune.
CREATE FUNCTION app.mel_communes_a_signaler()
RETURNS TABLE (territoire_id uuid, commune_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT DISTINCT territoire_id, commune_id FROM mel_question
   WHERE envoyee_le IS NULL
     AND cree_le < (date_trunc('day', now() AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris')
$$;

-- Rétention RGPD : questions posées à MEL, 30 jours.
CREATE FUNCTION app.purger_mel()
RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH d AS (DELETE FROM mel_question WHERE cree_le < now() - interval '30 days' RETURNING 1)
  SELECT count(*)::int FROM d
$$;

REVOKE EXECUTE ON FUNCTION app.mel_cout_du_mois(), app.mel_consommer(integer, integer, numeric),
  app.mel_communes_a_signaler(), app.purger_mel() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.mel_cout_du_mois(), app.mel_consommer(integer, integer, numeric),
  app.mel_communes_a_signaler(), app.purger_mel() TO tav_app;

-- ---------------------------------------------------------------------
-- FAQ de la plateforme : règles NATIONALES reprises de MAT (lib/mel.js,
-- DIRECT_RULES), réécrites sans rien de propre à Mézières. Le motif s’applique
-- à la question normalisée (minuscules, sans accents ni ponctuation : une
-- apostrophe devient une espace, d’où « .{0,4} » entre deux mots). {commune}
-- est remplacé par le nom de la commune. Priorité : la plus petite d’abord.
-- Testées par tests/db/mel.test.js.
-- ---------------------------------------------------------------------
SELECT set_config('app.role', 'super_admin', true);

INSERT INTO faq_entree (territoire_id, commune_id, question, motif, reponse, priorite, source) VALUES
(NULL, NULL, 'Qu’est-ce que la CNIL ?', $m$\bcnil\b|commission.{0,25}informatique$m$,
 $r$La CNIL (Commission nationale de l’informatique et des libertés) est l’autorité française indépendante de protection des données personnelles, à ne pas confondre avec la CNI (carte nationale d’identité). Informations et réclamations : https://www.cnil.fr — pour les données traitées par la mairie de {commune}, adressez-vous à la mairie.$r$, 10, 'reprise_mat'),
(NULL, NULL, 'Comment faire ma carte d’identité ?', $m$carte.{0,4}identit|\bcni\b|piece.{0,4}identit$m$,
 $r$La carte d’identité se fait dans une mairie équipée d’une station biométrique, sur rendez-vous, qui n’est pas forcément celle de {commune}. Trouvez la mairie habilitée la plus proche et prenez rendez-vous sur https://passeport.ants.gouv.fr/services/geolocaliser-une-mairie-habilitee — ce service officiel vaut pour la carte d’identité comme pour le passeport. Pièces habituelles : photo d’identité, justificatif de domicile, ancienne carte en cas de renouvellement.$r$, 20, 'reprise_mat'),
(NULL, NULL, 'Comment faire mon passeport ?', $m$passeport$m$,
 $r$Le passeport se fait dans une mairie équipée d’une station biométrique, sur rendez-vous, qui n’est pas forcément celle de {commune}. Trouvez la mairie habilitée la plus proche et prenez rendez-vous sur https://passeport.ants.gouv.fr/services/geolocaliser-une-mairie-habilitee — les délais s’allongent avant l’été : anticipez.$r$, 20, 'reprise_mat'),
(NULL, NULL, 'Comment obtenir un acte d’état civil ?',
 $m$acte.{0,6}(naissance|mariage|deces)|etat civil|extrait|^(?!.*(medical|radiation|scolari|ecole|absence|maladie|vaccin|inscription)).*certificat$m$,
 $r$Un acte de naissance, de mariage ou de décès se demande à la mairie de la commune où l’événement a eu lieu, sur place ou en ligne via https://www.service-public.gouv.fr — la démarche est gratuite. Pour un événement survenu à {commune}, adressez-vous à sa mairie.$r$, 30, 'reprise_mat'),
(NULL, NULL, 'Comment voter par procuration ?', $m$procuration$m$,
 $r$Pour voter par procuration : faites la demande en ligne sur https://www.maprocuration.gouv.fr puis validez votre identité en gendarmerie ou en commissariat (ou avec l’application France Identité), ou faites tout sur place avec le formulaire papier. Faites la démarche le plus tôt possible avant le scrutin.$r$, 40, 'reprise_mat'),
(NULL, NULL, 'Comment m’inscrire sur les listes électorales ?',
 $m$liste.{0,12}electorale|carte.{0,12}electorale|inscri\w*.{0,25}(voter|electoral|election)|electi\w*|electoral$m$,
 $r$Pour vous inscrire sur les listes électorales de {commune} : en ligne avec le téléservice https://www.service-public.gouv.fr/particuliers/vosdroits/R16396 ou à la mairie, avec une pièce d’identité et un justificatif de domicile récent. L’inscription est possible toute l’année, au plus tard le 6e vendredi avant un scrutin. Les jeunes recensés à 16 ans sont inscrits d’office à 18 ans.$r$, 50, 'reprise_mat'),
(NULL, NULL, 'Comment me faire recenser à 16 ans ?', $m$recensement (citoyen|militaire)|recenser|journee defense|\bjdc\b$m$,
 $r$Le recensement citoyen est obligatoire dans les 3 mois qui suivent le 16e anniversaire : présentez-vous à la mairie de {commune} avec une pièce d’identité et le livret de famille. L’attestation de recensement est demandée pour les examens et le permis de conduire ; le recensement entraîne la convocation à la Journée défense et citoyenneté et l’inscription d’office sur les listes électorales à 18 ans.$r$, 60, 'reprise_mat'),
(NULL, NULL, 'Comment se pacser ?', $m$\bpacs\b|pacser$m$,
 $r$Le PACS s’enregistre à la mairie de la commune où le couple fixe sa résidence commune, sur rendez-vous, ou chez un notaire. Pièces principales : convention de PACS, déclaration conjointe (formulaire cerfa), actes de naissance récents et pièces d’identité.$r$, 70, 'reprise_mat'),
(NULL, NULL, 'Comment déclarer mon changement d’adresse ?',
 $m$changement.{0,4}d.{0,4}adresse|changer.{0,4}d.{0,4}adresse|nouvelle adresse|reexpedition|suivi.{0,10}courrier|prevenir.{0,20}demenagement$m$,
 $r$Le téléservice « Je change de coordonnées », sur https://www.service-public.gouv.fr/particuliers/vosdroits/R11193 prévient en une fois plusieurs organismes (assurance maladie, caisses de retraite, impôts, France Travail, CAF). À faire en plus : employeur, banque, assurances, réexpédition du courrier auprès de La Poste, carte grise dans le mois sur https://immatriculation.ants.gouv.fr — et inscription sur les listes électorales de {commune}.$r$, 80, 'reprise_mat'),
(NULL, NULL, 'Quel formulaire pour une déclaration préalable ou un permis de construire ?',
 $m$cerfa|declaration prealable|permis de construire$m$,
 $r$Déclaration préalable : formulaire cerfa 16702 pour des constructions et travaux (clôture, abri de jardin, extension, ravalement), cerfa 16703 pour un aménagement (lotissement, division de terrain). Permis de construire d’une maison individuelle : cerfa 13406. Les anciens formulaires 13703, 13702 et 13404 sont abrogés depuis le 1er janvier 2025 : un dossier déposé sur l’un d’eux est refusé. Le dossier se dépose à la mairie de {commune} ; vérifiez d’abord les règles du plan local d’urbanisme.$r$, 90, 'reprise_mat');
