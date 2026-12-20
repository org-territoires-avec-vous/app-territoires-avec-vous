-- Info trafic (décision 0063) : l’adresse du flux SNCF « retards et
-- suppressions » posée en 0042 répondait 404 en recette (jamais lue). Adresse
-- relevée sur transport.data.gouv.fr le 20 décembre 2026. L’état de lecture
-- repart de zéro : l’ancien échec ne concerne plus cette adresse.
UPDATE transport_flux
   SET url = 'https://proxy.transport.data.gouv.fr/resource/sncf-gtfs-rt-trip-updates',
       echec_le = NULL, motif = NULL
 WHERE id = 'sncf-retards';
