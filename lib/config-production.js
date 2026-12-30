// Contrôle de la configuration de PRODUCTION, au démarrage (décision 0081).
//
// La répétition de production du 20 décembre 2026 l’a montré : sans SMTP, la
// demande de connexion répond « envoyé », l’envoi échoue dans les journaux, et
// l’élu attend un code qui n’arrivera jamais. Tout ce qui manque ainsi en
// production se voit TARD, chez un habitant ou un élu, jamais au déploiement.
// D’où le refus de démarrer : un déploiement qui échoue se voit tout de suite,
// et l’ancienne version reste en service.
//
// • erreurs : le service ne démarre pas (connexion des élus, notifications,
//   photos, mentions légales obligatoires, adresse réelle des habitants) ;
// • avertissements : le service démarre, une fonction annexe est éteinte —
//   chacun le dit dans le journal, une fois.
// Aucune valeur n’est jamais écrite dans le journal : seulement des noms.

import { CONTRAT } from './contrat.js';

const vide = (v) => v === undefined || String(v).trim() === '';

const OBLIGATOIRES = [
  ['SMTP_URL', 'e-mails (codes de connexion des élus, signalements aux mairies)'],
  ['MAIL_FROM', 'expéditeur des e-mails'],
  ['VAPID_PUBLIC_KEY', 'notifications push'],
  ['VAPID_PRIVATE_KEY', 'notifications push'],
  ['VAPID_SUBJECT', 'contact de l’émetteur des notifications push'],
  ['S3_ENDPOINT', 'stockage des photos et documents'],
  ['S3_REGION', 'stockage des photos et documents'],
  ['S3_BUCKET', 'stockage des photos et documents'],
  ['S3_ACCESS_KEY', 'stockage des photos et documents'],
  ['S3_SECRET_KEY', 'stockage des photos et documents'],
  ['PLATFORM_ADMIN_HOST', 'adresse de la console du super-admin'],
  ['HEBERGEUR_NOM', 'mentions légales (obligatoires)'],
  ['HEBERGEUR_ADRESSE', 'mentions légales (obligatoires)'],
  ['EXPLOITANT_NOM', 'contrat de sous-traitance proposé aux mairies (RGPD, article 28)'],
  ['EXPLOITANT_ADRESSE', 'contrat de sous-traitance proposé aux mairies (RGPD, article 28)'],
  ['EXPLOITANT_REPRESENTANT', 'contrat de sous-traitance proposé aux mairies (RGPD, article 28)'],
];

export function verifierConfigProduction(env = process.env, contrat = CONTRAT) {
  const erreurs = [];
  const avertissements = [];
  if (env.APP_ENV !== 'production') return { erreurs, avertissements };

  for (const [nom, role] of OBLIGATOIRES) if (vide(env[nom])) erreurs.push(`${nom} manquante : ${role}`);
  if (vide(env.DATABASE_URL) && (vide(env.DATABASE_MIGRATOR_URL) || vide(env.DATABASE_APP_PASSWORD))) {
    erreurs.push('DATABASE_URL manquante (ou DATABASE_MIGRATOR_URL + DATABASE_APP_PASSWORD pour la déduire)');
  }
  // Une acceptation donnée sur un projet ne vaut rien : à valider AVANT (décision 0095).
  if (contrat.projet) erreurs.push('contrat de sous-traitance encore au statut « projet » : le faire relire, puis « statut: valide » en tête de data/contrats/sous-traitance.md');
  // Derrière le proxy de l’hébergeur, sans TRUST_PROXY, toutes les requêtes
  // semblent venir du proxy : une seule adresse IP pour tous les habitants,
  // donc une seule limite de débit pour toute la commune (10 signalements à
  // l’heure pour tout le monde), et ni HTTPS reconnu ni HSTS. Le choix doit
  // être écrit, même pour le proxy local (« loopback »).
  if (vide(env.TRUST_PROXY)) {
    erreurs.push('TRUST_PROXY manquante : le nombre de proxys devant le service (à lire sur /sante/proxy, « sauts »), « loopback » derrière Caddy sur la même machine');
  } else if (env.TRUST_PROXY.trim() === 'true') {
    // « true » retient l’adresse la plus à gauche de X-Forwarded-For, celle que le
    // client écrit lui-même : une adresse inventée par requête, et plus aucune
    // limite de débit ne tient (constaté en recette, décision 0094).
    erreurs.push('TRUST_PROXY=true refusée : le client choisirait son adresse et contournerait les limites de débit. Mettre le nombre de proxys (à lire sur /sante/proxy, « sauts »)');
  }
  if (!vide(env.S3_ENDPOINT) && !/^https:\/\//i.test(env.S3_ENDPOINT)) erreurs.push('S3_ENDPOINT doit être en https://');
  if (!vide(env.SMTP_URL) && !/^smtps?:\/\//i.test(env.SMTP_URL)) erreurs.push('SMTP_URL doit commencer par smtp:// ou smtps://');
  if (!vide(env.RECETTE_SIREN) || !vide(env.RECETTE_COMMUNES)) erreurs.push('variables RECETTE_* présentes en production : configuration de recette recopiée ?');

  if (vide(env.SUPERVISION_EMAIL)) avertissements.push('SUPERVISION_EMAIL vide : alertes envoyées aux super-admins seulement');
  if (vide(env.MISTRAL_API_KEY)) avertissements.push('MISTRAL_API_KEY vide : MEL répond sans IA (FAQ et arbre seulement)');
  else if (vide(env.MISTRAL_BUDGET_MENSUEL_EUR) || vide(env.MISTRAL_PRIX_ENTREE_EUR) || vide(env.MISTRAL_PRIX_SORTIE_EUR)) {
    avertissements.push('budget ou prix Mistral manquants : le budget ne se vérifie pas, MEL répond sans IA');
  }
  if (vide(env.METEOFRANCE_VIGILANCE_URL)) avertissements.push('METEOFRANCE_VIGILANCE_URL vide : vigilance « non configurée »');
  if (vide(env.OPENAGENDA_API_KEY)) avertissements.push('OPENAGENDA_API_KEY vide : agendas OpenAgenda non importés');
  if (vide(env.SUPER_ADMIN_EMAIL)) avertissements.push('SUPER_ADMIN_EMAIL vide : aucun super-admin créé à ce démarrage');
  return { erreurs, avertissements };
}
