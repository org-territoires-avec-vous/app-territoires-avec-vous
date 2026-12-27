// Tâches planifiées dans le processus (T13). Sûres à plusieurs instances :
//   • publication des programmées : une seule requête atomique
//     (app.publier_programmees) — une publication n’est publiée, donc notifiée,
//     qu’une fois ;
//   • import des agendas iCal : idempotent (UID de la source).
// Une erreur est journalisée dans la console et n’arrête pas la boucle.
import { avantContexte, withContext } from '../db/contexte.js';
import { notifierPublication } from './push.js';
import { importerAgenda } from './agenda.js';
import { importerOpenAgenda } from './openagenda.js';
import { envoyerCorrections, purgerQuestions } from './mel-correction.js';
import { heureDeParis } from './dechetteries.js';
import { creerVerificateur, envoyerRapport } from './supervision.js';
import { tacheCarburants, tacheEnseignes } from './carburants.js';
import { tacheSorties } from './sorties.js';
import { tacheTransports } from './transports.js';
import { tacheTempsReel } from './transports-rt.js';
import { tacheAnnuaire } from './annuaire.js';
import { envoyerRecapAnnuaire } from './annuaire-interesses.js';
import { purgerLimites } from './limite.js';
import { purgerRgpd } from './purge-rgpd.js';
import { envoyerResumes } from './notifications.js';
import { releverTechnique } from './mesures.js';
import { tacheVigilance } from './vigilance-push.js';

export async function publierProgrammees(pool, envoyerPush) {
  const { rows } = await avantContexte(pool, (q) => q.query(
    'SELECT id, territoire_id, commune_id, canal, notifier FROM app.publier_programmees()',
  ));
  const notifications = [];
  for (const p of rows.filter((x) => x.notifier)) {
    // Titre et corps relus dans le contexte de la publication (la fonction d’entrée n’en renvoie rien).
    const ctx = { role: 'systeme', territoire: p.territoire_id, commune: p.commune_id };
    const { rows: [pub] } = await withContext(pool, ctx, (q) => q.query(
      'SELECT id, territoire_id, commune_id, canal, titre, corps FROM publication WHERE id = $1', [p.id],
    ));
    if (pub) notifications.push(await notifierPublication(pool, envoyerPush, pub));
  }
  return { publiees: rows.length, notifications };
}

export async function importerAgendas(pool, options) {
  const { rows } = await avantContexte(pool, (q) => q.query('SELECT commune_id, territoire_id, url FROM app.agendas_ical()'));
  const resultats = [];
  for (const a of rows) resultats.push({ commune_id: a.commune_id, ...(await importerAgenda(pool, a, options)) });
  return resultats;
}

// OpenAgenda (décision 0066) : relu au plus toutes les 3 heures par commune ; un
// échec est retenté à l’heure suivante (la date n’avance qu’après un import réussi).
export async function importerOpenAgendas(pool, { maintenant = new Date(), ...options } = {}) {
  const { rows } = await avantContexte(pool, (q) => q.query('SELECT commune_id, territoire_id, agenda, code_insee, nom, le FROM app.agendas_openagenda()'));
  const resultats = [];
  for (const a of rows) {
    if (a.le && maintenant - a.le < 3 * 3600_000 - 60_000) continue;
    resultats.push({ commune_id: a.commune_id, ...(await importerOpenAgenda(pool, a, { ...options, maintenant })) });
  }
  return resultats;
}

// MEL (T18) : purge des questions de plus de 30 jours, puis, à partir de 7 h
// (heure de Paris), le mail de correction des questions de la veille. Lancé
// toutes les heures : sans effet une fois le mail du jour envoyé.
export async function tacheMel(pool, envoyerMail, maintenant = new Date()) {
  const purgees = await purgerQuestions(pool);
  if (heureDeParis(maintenant).heure < '07:00') return { purgees, corrections: [] };
  return { purgees, corrections: await envoyerCorrections(pool, envoyerMail) };
}

// Annuaire (T31) : à partir de 7 h (heure de Paris), le récapitulatif à la
// mairie des gestes des intéressés de la veille. Sans effet une fois envoyé.
export async function tacheRecapAnnuaire(pool, envoyerMail, maintenant = new Date()) {
  if (heureDeParis(maintenant).heure < '07:00') return [];
  return envoyerRecapAnnuaire(pool, envoyerMail);
}

export function demarrerTaches(pool, { envoyerPush, envoyerMail = null, stockage = null, sourcesEnvironnement = null }) {
  const tour = (nom, fn) => () => fn().catch((e) => console.error(`tâche ${nom} : ${e.message}`));
  const minute = setInterval(() => {
    tour('publications programmées', () => publierProgrammees(pool, envoyerPush))();
    // Info trafic (décision 0063) : chaque flux est relu toutes les deux minutes (110 s d’écart au moins, en base).
    tour('info trafic', () => tacheTempsReel(pool, { envoyerMail }))();
  }, 60_000);
  const heure = setInterval(() => {
    tour('agendas iCal', () => importerAgendas(pool))();
    tour('agendas OpenAgenda', () => importerOpenAgendas(pool))();
    // Sorties autour de nous (décision 0072) : chaque agenda relu au plus toutes les 3 heures.
    tour('sorties', () => tacheSorties(pool))();
    tour('MEL', () => tacheMel(pool, envoyerMail))();
    // Relevé du jour (décision 0092) d’abord : le mail du matin le compte.
    tour('supervision quotidienne', async () => {
      await tour('relevé technique', () => releverTechnique(pool))();
      return envoyerRapport(pool, envoyerMail);
    })();
    tour('carburants', async () => { await tacheCarburants(pool, { envoyerMail }); return tacheEnseignes(pool); })();
    tour('bus et trains', () => tacheTransports(pool, { envoyerMail }))();
    // Entreprises et associations (T31) : chaque commune relue une fois par semaine.
    tour('annuaire', () => tacheAnnuaire(pool, { envoyerMail }))();
    tour('annuaire-recap', () => tacheRecapAnnuaire(pool, envoyerMail))();
    // Résumé quotidien des signalements et des idées (décision 0090).
    tour('résumé quotidien', () => envoyerResumes(pool, envoyerMail))();
    // Limites de débit (décision 0078) : les fenêtres finies s’effacent.
    tour('limites de débit', () => purgerLimites(pool))();
    // Durées de conservation annoncées aux habitants (décision 0082).
    tour('purges RGPD', () => purgerRgpd(pool, { stockage }))();
  }, 3600_000);
  // Carburants (T29) : une première lecture peu après le démarrage, pour ne
  // pas attendre une heure ; sans effet si une autre instance a lu il y a peu.
  // Enseignes (OpenStreetMap) : à la suite des prix, une fois par jour.
  const premiere = setTimeout(tour('carburants', async () => { await tacheCarburants(pool, { envoyerMail }); return tacheEnseignes(pool); }), 30_000);
  premiere.unref?.();
  // Bus et trains (T30) : une lecture par jour (20 h d’écart au moins) ; la
  // première peu après le démarrage, sans effet si les horaires sont récents.
  const premiereTransports = setTimeout(tour('bus et trains', () => tacheTransports(pool, { envoyerMail })), 90_000);
  premiereTransports.unref?.();
  // Annuaire (T31) : un premier tour peu après le démarrage. Sans lui, rien
  // n’était lu avant une heure de service continu — jamais sur un hébergement
  // qui s’endort (recette) : « aucune entreprise ».
  const premiereAnnuaire = setTimeout(tour('annuaire', () => tacheAnnuaire(pool, { envoyerMail })), 150_000);
  premiereAnnuaire.unref?.();
  // Relevé technique : aussi peu après le démarrage, un hébergement qui
  // s’endort (recette) n’atteignant jamais une heure de service continu.
  const premierReleve = setTimeout(tour('relevé technique', () => releverTechnique(pool)), 60_000);
  premierReleve.unref?.();
  // Supervision (T19) : disponibilité, erreurs, budgets ; alertes immédiates.
  const verifier = creerVerificateur({ envoyerMail });
  const cinqMinutes = setInterval(tour('supervision', () => verifier(pool)), 5 * 60_000);
  cinqMinutes.unref?.();
  // Alertes météo (décision 0093) : le flux est gardé 15 minutes par la source ;
  // un premier tour peu après le démarrage (hébergement qui s’endort).
  const alertes = tour('alertes météo', () => tacheVigilance(pool, envoyerPush, sourcesEnvironnement));
  const vigilance = setInterval(alertes, 5 * 60_000);
  vigilance.unref?.();
  const premiereVigilance = setTimeout(alertes, 20_000);
  premiereVigilance.unref?.();
  minute.unref?.();
  heure.unref?.();
  return () => { clearTimeout(premiere); clearTimeout(premiereTransports); clearTimeout(premiereAnnuaire); clearTimeout(premierReleve); clearInterval(minute); clearInterval(heure); clearInterval(cinqMinutes); clearInterval(vigilance); clearTimeout(premiereVigilance); };
}
