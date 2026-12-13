// Import d’un agenda iCal en lecture (BF-10, T13) : les événements de la source
// deviennent des publications « evenement » de la commune, marquées
// `source_ical` (non modifiables à la main : migration 0009). En cas d’échec de
// la source, RIEN n’est retiré : on garde les événements déjà importés et l’état
// de l’import nomme la panne.
import { withContext } from '../db/contexte.js';
import { lireIcal } from './ical.js';
import { PREFIXE } from './openagenda.js';

const MAX_OCTETS = 2 * 1024 * 1024;

async function telecharger(url, f) {
  const r = await f(url, { signal: AbortSignal.timeout(20_000), headers: { accept: 'text/calendar' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const texte = await r.text();
  if (texte.length > MAX_OCTETS) throw new Error('agenda trop volumineux');
  return texte;
}

export async function importerAgenda(pool, { commune_id, territoire_id, url }, { fetch: f = fetch } = {}) {
  const ctx = { role: 'systeme', territoire: territoire_id, commune: commune_id };
  let evenements;
  try {
    evenements = lireIcal(await telecharger(url, f));
  } catch (e) {
    const etat = `indisponible : ${e.message}`.slice(0, 300);
    await withContext(pool, ctx, (q) => q.query(
      'UPDATE commune_preference SET agenda_ical_etat = $2 WHERE commune_id = $1', [commune_id, etat],
    ));
    return { ok: false, etat };
  }
  return withContext(pool, ctx, async (q) => {
    for (const e of evenements) {
      const debut = e.debut.instant;
      const fin = e.fin?.instant ?? null;
      await q.query(
        `INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, debut, fin, lieu, source_ical, statut, publie_le)
         VALUES ($1, $2, 'commune', 'evenement', $3, $4, $5, $6, $7, $8, 'publiee', now())
         ON CONFLICT (commune_id, source_ical) WHERE source_ical IS NOT NULL
         DO UPDATE SET titre = EXCLUDED.titre, corps = EXCLUDED.corps, debut = EXCLUDED.debut, fin = EXCLUDED.fin, lieu = EXCLUDED.lieu`,
        [territoire_id, commune_id, e.titre || 'Événement', e.description ?? '', debut, fin, e.lieu ?? null, e.uid],
      );
    }
    // Retirés de la source ⇒ retirés de l’agenda (la source fait foi). Les
    // événements d’OpenAgenda ont leur propre import (décision 0066) : intouchés ici.
    const { rowCount: retires } = await q.query(
      `DELETE FROM publication WHERE commune_id = $1 AND source_ical IS NOT NULL AND source_ical NOT LIKE $3
          AND NOT (source_ical = ANY($2))`,
      [commune_id, evenements.map((e) => e.uid), `${PREFIXE}%`],
    );
    const etat = `${evenements.length} événement(s) importé(s)`;
    await q.query(
      'UPDATE commune_preference SET agenda_ical_le = now(), agenda_ical_etat = $2 WHERE commune_id = $1', [commune_id, etat],
    );
    return { ok: true, etat, importes: evenements.length, retires };
  });
}
