-- =====================================================================
-- Tronc commun de MEL (décision 0060, demande du porteur du 13 décembre 2026).
-- 1. Règles NATIONALES de MAT encore absentes de la FAQ de la plateforme
--    (urbanisme courant, basse-cour, aide au raccordement fibre, compteurs),
--    réécrites sans rien de Mézières ({commune} = nom de la commune).
-- 2. Modèles de FAQ du territoire (data/mel-modeles.json) : règles d’un
--    département ou d’une intercommunalité, que l’intercommunalité ajoute en un
--    clic. `modele` garde l’identifiant du modèle : un modèle ne s’ajoute
--    qu’une fois par territoire.
-- Priorités : avant le cerfa (90) ; une question qui nomme le cerfa lui reste.
-- Chaque réponse d’urbanisme donne ses formulaires (16702, 13406).
-- =====================================================================

ALTER TABLE faq_entree ADD COLUMN modele text CHECK (modele ~ '^[a-z0-9-]{1,60}$');
CREATE UNIQUE INDEX faq_entree_modele ON faq_entree (territoire_id, modele) WHERE modele IS NOT NULL;
ALTER TABLE faq_entree ADD CONSTRAINT faq_entree_modele_territoire
  CHECK (modele IS NULL OR (territoire_id IS NOT NULL AND commune_id IS NULL));

SELECT set_config('app.role', 'super_admin', true);

INSERT INTO faq_entree (territoire_id, commune_id, question, motif, reponse, priorite, source) VALUES
(NULL, NULL, 'Comment financer les travaux de raccordement à la fibre ?',
 $m$(aide|subvention|financ|prime|rembours|coup de pouce|\basp\b).*fibre|fibre.*(aide|subvention|financ|prime|rembours|\basp\b)|attestation.{0,4}echec$m$,
 $r$Aide de l’État aux travaux de raccordement à la fibre : si vous avez souscrit un abonnement fibre mais que votre opérateur n’a pas pu vous raccorder parce que des travaux sont nécessaires sur votre propriété (fourreau absent ou bouché, tranchée…), il vous remet une « attestation d’échec de raccordement ». Elle ouvre droit à une aide forfaitaire de l’État, dont le montant dépend de l’ampleur des travaux. Particuliers : propriétaire ou locataire, pour votre résidence principale, sous condition de quotient familial, et sans avoir déjà reçu une aide pour ces travaux. Très petites entreprises : local professionnel individuel, moins de 10 salariés, activité depuis au moins un an. 1) C’est vous qui déposez la demande, en ligne, sur le portail de l’Agence de services et de paiement (ASP) — https://puma.asp-public.fr/puma/aide/rcf-dpc — attestation de votre opérateur à l’appui. 2) Vous faites réaliser les travaux par l’entreprise de votre choix ; c’est elle qui demande ensuite le paiement de l’aide à l’ASP. 3) La mairie de {commune} n’instruit pas ce dossier : le dispositif relève de l’État. Il est temporaire : plafond de ressources, montants et dates sont sur la page de l’ASP — https://www.asp.gouv.fr/aides/fibre-optique-aide-au-raccordement — et dans la FAQ officielle — https://www.economie.gouv.fr/treshautdebit/faq-aide-la-realisation-des-travaux-en-domaine-prive-pour-le-raccordement-un-reseau-en-fibre-optique$r$,
 81, 'reprise_mat'),
(NULL, NULL, 'Faut-il une autorisation pour une clôture ?',
 $m$^(?!.*cerfa).*(cloture|portail|grillage|palissade|muret)$m$,
 $r$Une clôture n’est soumise à déclaration préalable que dans certains cas : si la commune l’a décidé par délibération, en secteur protégé (abords d’un monument historique, site classé ou inscrit…), ou si le plan local d’urbanisme l’impose (article R421-12 du code de l’urbanisme). Dans tous les cas, elle doit respecter les règles du plan local d’urbanisme (hauteur, matériaux, aspect). Avant les travaux, demandez à la mairie de {commune} si une déclaration est nécessaire sur votre parcelle ; le formulaire est le cerfa 16702.$r$,
 82, 'reprise_mat'),
(NULL, NULL, 'Faut-il une autorisation pour un abri de jardin ?',
 $m$^(?!.*cerfa).*(abri|cabane|chalet|appentis)$m$,
 $r$Pour un abri de jardin, ou toute annexe non accolée à la maison : moins de 5 m² (emprise au sol et surface de plancher), aucune formalité ; de 5 à 20 m², déclaration préalable ; au-delà de 20 m², permis de construire. Le plan local d’urbanisme peut fixer des règles d’implantation, de hauteur et d’aspect : renseignez-vous auprès de la mairie de {commune} avant les travaux. Formulaires : déclaration préalable, cerfa 16702 ; permis de construire, cerfa 13406.$r$,
 83, 'reprise_mat'),
(NULL, NULL, 'Faut-il une autorisation pour une piscine ?',
 $m$^(?!.*cerfa).*(piscine|bassin)$m$,
 $r$Pour une piscine enterrée ou semi-enterrée : bassin de 10 m² ou moins, aucune formalité ; de plus de 10 m² à 100 m², déclaration préalable (piscine non couverte, ou couverture de moins de 1,80 m de haut) ; plus de 100 m², ou couverture de 1,80 m ou plus, permis de construire. Une piscine privée enterrée doit être équipée d’un dispositif de sécurité normalisé (barrière, couverture, abri ou alarme). Le plan local d’urbanisme peut fixer des règles d’implantation : renseignez-vous auprès de la mairie de {commune}. Formulaires : déclaration préalable, cerfa 16702 ; permis de construire, cerfa 13406.$r$,
 84, 'reprise_mat'),
(NULL, NULL, 'Faut-il une autorisation pour agrandir ma maison ?',
 $m$^(?!.*cerfa).*(extension|agrandi|veranda|garage)$m$,
 $r$Pour agrandir votre maison (extension, véranda, garage accolé) : moins de 5 m², aucune formalité ; jusqu’à 20 m², déclaration préalable — jusqu’à 40 m² dans une zone urbaine (U) d’un plan local d’urbanisme ; au-delà, permis de construire. Si la surface de la maison dépasse 150 m² après travaux, le permis de construire et le recours à un architecte sont obligatoires. La mairie de {commune} vous indique la zone de votre parcelle et les règles qui s’y appliquent. Formulaires : déclaration préalable, cerfa 16702 ; permis de construire, cerfa 13406.$r$,
 85, 'reprise_mat'),
(NULL, NULL, 'Puis-je avoir des poules ou des ruches ?',
 $m$poulailler|\bpoules?\b|volaille|basse.?cour|clapier|\bruches?\b|abeille$m$,
 $r$Pour un poulailler ou une basse-cour à usage familial : côté urbanisme, comme toute annexe — moins de 5 m², aucune formalité ; de 5 à 20 m², déclaration préalable ; plus de 20 m², permis de construire. Côté voisinage, le règlement sanitaire départemental s’applique (propreté, éloignement des habitations voisines, odeurs et nuisances). Un petit élevage familial est admis ; au-delà de 50 volailles, des règles d’élevage supplémentaires s’appliquent. Les ruches se déclarent chaque année, dès la première, en ligne sur https://www.mesdemarches.agriculture.gouv.fr — Pour les règles locales sur votre parcelle, renseignez-vous auprès de la mairie de {commune}.$r$,
 86, 'reprise_mat'),
(NULL, NULL, 'Comment ouvrir les compteurs d’eau, d’électricité et de gaz ?',
 $m$compteur|ouvrir.{0,20}(eau|electricite|gaz)|mise en service.{0,20}(eau|electricite|gaz)|abonnement.{0,10}(eau|electricite|gaz)|(electricite|gaz).{0,20}(ouverture|souscri|abonnement|emmenag)|souscri\w*.{0,20}(eau|electricite|gaz)$m$,
 $r$Eau, électricité et gaz : contactez les fournisseurs avant votre emménagement pour la mise en service des compteurs — comptez quelques jours de délai. Relevez les index le jour de votre arrivée et conservez-les. L’électricité et le gaz se souscrivent auprès du fournisseur de votre choix. L’eau potable et l’assainissement dépendent du service qui dessert {commune} (commune, syndicat ou intercommunalité) : la mairie vous indique lequel.$r$,
 87, 'reprise_mat');
