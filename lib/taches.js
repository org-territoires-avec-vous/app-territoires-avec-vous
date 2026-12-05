// Tâches planifiées dans le processus (T13). Sûres à plusieurs instances :
//   • publication des programmées : une seule requête atomique
//     (app.publier_programmees) — une publication n’est publiée, donc notifiée,
//     qu’une fois ;
//   • import des agendas iCal : idempotent (UID de la source).
// Une erreur est journalisée dans la console et n’arrête pas la boucle.
import { avantContexte, withContext } from '../db/contexte.js';
import { notifierPublication } from './push.js';
import { importerAgenda } from './agenda.js';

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

export function demarrerTaches(pool, { envoyerPush }) {
  const tour = (nom, fn) => () => fn().catch((e) => console.error(`tâche ${nom} : ${e.message}`));
  const minute = setInterval(tour('publications programmées', () => publierProgrammees(pool, envoyerPush)), 60_000);
  const heure = setInterval(tour('agendas iCal', () => importerAgendas(pool)), 3600_000);
  minute.unref?.();
  heure.unref?.();
  return () => { clearInterval(minute); clearInterval(heure); };
}
