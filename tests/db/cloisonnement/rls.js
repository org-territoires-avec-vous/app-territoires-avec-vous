// Contrôle sur le catalogue : toute table d’un schéma doit avoir la RLS activée,
// FORCÉE (sinon le propriétaire la contourne) et au moins une politique (sinon
// elle ne renvoie rien… jusqu’au jour où quelqu’un la désactive « pour débloquer »).
//
// Seules échappent les tables de la plateforme listées dans EXEMPTEES, et à une
// condition : ne porter ni territoire_id ni commune_id. Une table communale ne
// peut donc pas être exemptée par erreur.

// Référentiels et tables techniques sans donnée communale (docs/schema.sql §12-13).
// L’accès de tav_app à lien_connexion et session est restreint par les droits (T03).
export const EXEMPTEES = new Map([
  ['palette_couleur', 'palette fermée, commune à toute la plateforme (décision 0011)'],
  ['module', 'catalogue des modules, commun à la plateforme'],
  ['utilisateur', 'comptes admin, rattachés aux communes par role_attribution'],
  ['lien_connexion', 'jetons hachés, accès par app.consommer_lien() seulement'],
  ['session', 'sessions hachées, accès par fonction seulement'],
  ['limite_connexion', 'empreintes des demandes de lien (limitation de débit), accès par fonction seulement'],
  ['tache_execution', 'journal des tâches planifiées, sans donnée communale'],
  ['referentiel_cache', 'réponses des API publiques (geo.api, Annuaire…)'],
  ['mel_consommation', 'coût de l’IA par mois, toute la plateforme ; lu par le super-admin seul (politique super_lire, décision 0050)'],
  ['releve_technique', 'taille de la base et des fichiers, un relevé par jour pour la plateforme ; super-admin seul (décision 0092)'],
  ['sauvegarde', 'date des sauvegardes vérifiées de toute la base ; notées par le propriétaire, lues par le super-admin seul (décision 0092)'],
  ['vigilance_envoi', 'dernière alerte météo envoyée par département, sans donnée communale ; accès par fonction seulement (décision 0093)'],
  ['carburant_station', 'stations du flux public des carburants, communes à toute la plateforme ; écrites par la tâche seule (décision 0058)'],
  ['carburant_prix', 'prix du flux public des carburants, par station et par carburant ; écrits par la tâche seule (décision 0058)'],
  ['carburant_flux', 'état de la lecture du flux des carburants, une ligne pour la plateforme (décision 0058)'],
  ['transport_source', 'sources publiques des horaires (Rémi, SNCF) et état de leur lecture, communes à la plateforme (décision 0062)'],
  ['transport_arret', 'arrêts et gares lus aux sources publiques, communs à la plateforme ; écrits par la tâche seule (décision 0062)'],
  ['transport_depart', 'départs lus aux sources publiques, communs à la plateforme ; écrits par la tâche seule (décision 0062)'],
  ['transport_flux', 'flux temps réel publics (info trafic) et état de leur lecture, communs à la plateforme (décision 0063)'],
  ['transport_rt', 'retards et suppressions lus aux flux publics, communs à la plateforme ; écrits par la tâche seule (décision 0063)'],
  ['transport_alerte', 'alertes lues aux flux publics, communes à la plateforme ; écrites par la tâche seule (décision 0063)'],
  ['plateforme_environnement', 'recette ou production, écrit par le propriétaire au démarrage (décision 0032)'],
]);

// Renvoie la liste des défauts, vide si tout est conforme. Lit le catalogue :
// pg_class.relrowsecurity / relforcerowsecurity et pg_policy.
export async function defautsRls(client, schema = 'public', exemptees = EXEMPTEES) {
  const { rows } = await client.query(
    `SELECT c.relname AS table, c.relrowsecurity AS rls, c.relforcerowsecurity AS forcee,
            (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS politiques,
            EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND NOT a.attisdropped
                      AND a.attname IN ('territoire_id', 'commune_id')) AS communale
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1 AND c.relkind IN ('r', 'p')
      ORDER BY c.relname`,
    [schema],
  );
  const defauts = [];
  for (const r of rows) {
    if (exemptees.has(r.table)) {
      if (r.communale) defauts.push(`${r.table} : exemptée mais porte territoire_id ou commune_id`);
      continue;
    }
    if (!r.rls) defauts.push(`${r.table} : RLS non activée`);
    else if (!r.forcee) defauts.push(`${r.table} : RLS non forcée (le propriétaire la contourne)`);
    if (r.politiques === 0) defauts.push(`${r.table} : aucune politique`);
  }
  return defauts;
}
