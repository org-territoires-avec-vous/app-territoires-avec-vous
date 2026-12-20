// Import d’un agenda OpenAgenda (décision 0066), sur le modèle de l’import iCal
// (décision 0022) : les événements deviennent des publications « evenement »
// de la commune, en lecture seule (`source_ical` = « openagenda:<agenda>:<uid> »).
//
// Règles :
//   • seuls les événements situés DANS la commune sont importés (code INSEE du
//     lieu, sinon nom de la ville) : un même agenda d’office de tourisme peut
//     servir à toutes les communes du territoire, chacune n’y prend que les siens ;
//   • un événement sans lieu, ou ailleurs, n’est pas importé (rien de deviné) ;
//   • un événement déjà dans l’agenda de la commune (saisi ou iCal : même jour,
//     même titre) n’est pas importé une seconde fois ;
//   • source en panne ⇒ RIEN n’est retiré, l’état nomme la panne ;
//   • retiré de la source ⇒ retiré de l’agenda (la source fait foi).
// API v2 d’OpenAgenda (clé de lecture : OPENAGENDA_API_KEY, comme MAT).
import { withContext } from '../db/contexte.js';

export const PREFIXE = 'openagenda:';
const API = 'https://api.openagenda.com/v2';
const PAR_PAGE = 100;
const PAGES_MAX = 10;

// Identifiant d’agenda : un nombre, ou une adresse OpenAgenda qui le contient
// (« …/agendas/12345678/… », par exemple l’adresse d’export).
export function lireIdentifiant(v) {
  if (v === null || v === '') return { agenda: null };
  if (typeof v !== 'string' && typeof v !== 'number') return { erreur: 'agenda OpenAgenda : identifiant attendu' };
  const s = String(v).trim();
  const m = /^\d{1,12}$/.test(s) ? s : /^https:\/\/(?:[\w-]+\.)?openagenda\.com\/(?:.*\/)?agendas\/(\d{1,12})(?:[/?#]|$)/.exec(s)?.[1];
  return m ? { agenda: m } : { erreur: 'agenda OpenAgenda : identifiant numérique (ou adresse contenant « /agendas/<nombre> ») attendu' };
}

// Un champ OpenAgenda est une chaîne, ou un objet par langue.
export const texte = (v) => (typeof v === 'string' ? v : (v && typeof v === 'object' ? (v.fr ?? Object.values(v).find((x) => typeof x === 'string') ?? '') : '')).trim();

// Même normalisation que MEL : minuscules, sans accents ni ponctuation.
export const normaliserNom = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').replace(/\bst\b/g, 'saint').replace(/\bste\b/g, 'sainte').trim();

// Le lieu est-il dans la commune ? Code INSEE d’abord ; sinon, nom de la ville.
export function dansLaCommune(lieu, commune) {
  if (!lieu || typeof lieu !== 'object') return false;
  const insee = typeof lieu.insee === 'string' ? lieu.insee.trim() : '';
  if (insee) return insee === commune.code_insee;
  const ville = normaliserNom(lieu.city);
  return ville !== '' && ville === normaliserNom(commune.nom);
}

// L’occurrence à afficher : la première qui n’est pas terminée ; à défaut
// d’horaires lisibles, la prochaine annoncée par la source.
export function prochainHoraire(ev, maintenant = new Date()) {
  const lire = (t) => {
    const debut = new Date(t?.begin);
    const fin = t?.end ? new Date(t.end) : null;
    return Number.isNaN(debut.getTime()) ? null : { debut, fin: fin && !Number.isNaN(fin.getTime()) ? fin : null };
  };
  const horaires = (Array.isArray(ev.timings) ? ev.timings : []).map(lire).filter(Boolean)
    .filter((h) => (h.fin ?? h.debut) >= maintenant).sort((a, b) => a.debut - b.debut);
  return horaires[0] ?? (ev.nextTiming ? lire(ev.nextTiming) : null);
}

// Statut OpenAgenda : 4 reporté, 6 annulé (le titre le dit, rien d’autre).
const ETATS = { 4: 'Reporté', 6: 'Annulé' };

// Adresse publique de l’événement, comme MAT (js/mat-widgets.js).
export function lien(ev, agenda) {
  if (ev.originAgenda?.slug && ev.slug) return `https://openagenda.com/${ev.originAgenda.slug}/events/${ev.slug}`;
  return `https://openagenda.com/agendas/${agenda}/events/${ev.uid}`;
}

// Événements d’une page de l’API → publications de la commune.
export function versPublications(evenements, agenda, commune, maintenant = new Date()) {
  const retenus = []; let ailleurs = 0;
  for (const ev of evenements) {
    if (ev?.uid === undefined || ev.uid === null) continue;
    if (!dansLaCommune(ev.location, commune)) { ailleurs += 1; continue; }
    const h = prochainHoraire(ev, maintenant);
    if (!h) continue;
    const titre = texte(ev.title);
    if (!titre) continue;
    const etat = ETATS[ev.status];
    const description = texte(ev.longDescription) || texte(ev.description);
    const lieu = [texte(ev.location.name), texte(ev.location.address)].filter(Boolean).join(', ');
    retenus.push({
      source: `${PREFIXE}${agenda}:${ev.uid}`,
      titre: (etat ? `${etat} — ${titre}` : titre).slice(0, 200),
      corps: `${description ? `${description}\n\n` : ''}Source : OpenAgenda — ${lien(ev, agenda)}`.slice(0, 5000),
      debut: h.debut, fin: h.fin, lieu: lieu.slice(0, 300) || null,
    });
  }
  return { retenus, ailleurs };
}

export async function lirePages(agenda, cle, f) {
  const evenements = [];
  let apres = null;
  for (let page = 0; page < PAGES_MAX; page += 1) {
    const p = new URLSearchParams({ key: cle, size: String(PAR_PAGE), monolingual: 'fr', detailed: '1' });
    p.append('relative[]', 'current');
    p.append('relative[]', 'upcoming');
    for (const a of apres ?? []) p.append('after[]', String(a));
    const r = await f(`${API}/agendas/${agenda}/events?${p}`, { signal: AbortSignal.timeout(20_000), headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    if (!Array.isArray(d?.events)) throw new Error('réponse sans liste d’événements');
    evenements.push(...d.events);
    if (!Array.isArray(d.after) || !d.after.length || d.events.length < PAR_PAGE) return evenements;
    apres = d.after;
  }
  return evenements; // au-delà de 1 000 événements à venir, les suivants attendent le prochain passage
}

export const jourParis = (d) => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(d);

export async function importerOpenAgenda(pool, { commune_id, territoire_id, agenda, code_insee, nom },
  { fetch: f = fetch, cle = process.env.OPENAGENDA_API_KEY, maintenant = new Date() } = {}) {
  const ctx = { role: 'systeme', territoire: territoire_id, commune: commune_id };
  // Échec : l’état nomme la panne, la date du dernier import réussi reste.
  const noter = (etat) => withContext(pool, ctx, (q) => q.query(
    'UPDATE commune_preference SET agenda_openagenda_etat = $2 WHERE commune_id = $1', [commune_id, etat.slice(0, 300)],
  ));
  if (!cle) {
    const etat = 'indisponible : clé OpenAgenda non configurée sur la plateforme';
    await noter(etat);
    return { ok: false, etat };
  }
  let lus;
  try {
    lus = versPublications(await lirePages(agenda, cle, f), agenda, { code_insee, nom }, maintenant);
  } catch (e) {
    const etat = `indisponible : ${e.message}`;
    await noter(etat);
    return { ok: false, etat };
  }
  return withContext(pool, ctx, async (q) => {
    // Déjà dans l’agenda par une autre voie (saisie, iCal) : même jour, même titre.
    const { rows: autres } = await q.query(
      `SELECT titre, debut FROM publication WHERE commune_id = $1 AND type = 'evenement' AND debut IS NOT NULL
          AND (source_ical IS NULL OR source_ical NOT LIKE $2)`, [commune_id, `${PREFIXE}%`],
    );
    const cle2 = (titre, debut) => `${jourParis(debut)}|${normaliserNom(titre)}`;
    const deja = new Set(autres.map((p) => cle2(p.titre, p.debut)));
    let doublons = 0;
    const gardes = [];
    for (const e of lus.retenus) {
      if (deja.has(cle2(e.titre, e.debut))) { doublons += 1; continue; }
      gardes.push(e);
      await q.query(
        `INSERT INTO publication (territoire_id, commune_id, canal, type, titre, corps, debut, fin, lieu, source_ical, statut, publie_le)
         VALUES ($1, $2, 'commune', 'evenement', $3, $4, $5, $6, $7, $8, 'publiee', now())
         ON CONFLICT (commune_id, source_ical) WHERE source_ical IS NOT NULL
         DO UPDATE SET titre = EXCLUDED.titre, corps = EXCLUDED.corps, debut = EXCLUDED.debut, fin = EXCLUDED.fin, lieu = EXCLUDED.lieu`,
        [territoire_id, commune_id, e.titre, e.corps, e.debut, e.fin, e.lieu, e.source],
      );
    }
    const { rowCount: retires } = await q.query(
      'DELETE FROM publication WHERE commune_id = $1 AND source_ical LIKE $2 AND NOT (source_ical = ANY($3))',
      [commune_id, `${PREFIXE}%`, gardes.map((e) => e.source)],
    );
    const etat = `${gardes.length} événement(s) importé(s)`
      + (lus.ailleurs ? `, ${lus.ailleurs} situé(s) hors de la commune ou sans lieu` : '')
      + (doublons ? `, ${doublons} déjà dans l’agenda` : '');
    await q.query('UPDATE commune_preference SET agenda_openagenda_etat = $2, agenda_openagenda_le = now() WHERE commune_id = $1', [commune_id, etat.slice(0, 300)]);
    return { ok: true, etat, importes: gardes.length, ailleurs: lus.ailleurs, doublons, retires };
  });
}
