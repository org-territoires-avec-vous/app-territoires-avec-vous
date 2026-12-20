// Sorties autour de nous (décision 0072) : l’écran « Événements » de MAT
// (« Sorties à 20 km »), avec un vrai rayon.
//
//   • Les agendas OpenAgenda lus sont choisis par l’intercommunalité, pour tout
//     son territoire ; des modèles (data/sorties-modeles.json, rattachés à un
//     département) lui sont proposés. Aucun agenda dans le code.
//   • Un événement n’est gardé que si son LIEU a des coordonnées, et la base ne
//     garde que ceux du rayon d’une commune servie (app.sorties_importer).
//   • Les doublons sont écartés à l’affichage : même identifiant OpenAgenda
//     (un événement partagé entre agendas le garde), puis même jour de Paris
//     et même titre normalisé — y compris avec l’agenda du territoire, qui
//     passe toujours devant. Deux rédactions différentes du même événement
//     passent : un doublon visible vaut mieux qu’un événement disparu.
//   • Source en panne ⇒ rien n’est retiré, l’état nomme la panne.
import { readFileSync } from 'node:fs';
import { avantContexte } from '../db/contexte.js';
import { jourParis, lien, lirePages, lireIdentifiant, normaliserNom, prochainHoraire, texte } from './openagenda.js';

export const cleDoublon = (titre, debut) => `${jourParis(new Date(debut))}|${normaliserNom(titre)}`;

const ETATS = { 4: 'Reporté', 6: 'Annulé' };
const nombre = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));

// Événements d’un agenda → sorties (avec coordonnées) ; les autres sont comptés.
export function versSorties(evenements, agenda, maintenant = new Date()) {
  const retenus = []; let sansLieu = 0;
  for (const ev of evenements) {
    if (ev?.uid === undefined || ev.uid === null) continue;
    const h = prochainHoraire(ev, maintenant);
    const titre = texte(ev.title);
    if (!h || !titre) continue;
    const lat = nombre(ev.location?.latitude); const lon = nombre(ev.location?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) { sansLieu += 1; continue; }
    const etat = ETATS[ev.status];
    const t = (etat ? `${etat} — ${titre}` : titre).slice(0, 200);
    const ville = texte(ev.location.city).slice(0, 120) || null;
    const lieu = [texte(ev.location.name), texte(ev.location.address)].filter(Boolean).join(', ').slice(0, 300) || null;
    retenus.push({
      uid: String(ev.uid).slice(0, 40), titre: t, cle: cleDoublon(titre, h.debut).slice(0, 260),
      debut: h.debut.toISOString(), fin: h.fin ? h.fin.toISOString() : null,
      lieu, ville, latitude: lat, longitude: lon, lien: lien(ev, agenda).slice(0, 500),
    });
  }
  return { retenus, sansLieu };
}

// Dédoublonnage, dans l’ordre reçu (le premier vu l’emporte). Chaque élément
// porte `cle` et, s’il vient d’OpenAgenda, `uid`. Renvoie gardés et écartés.
export function dedoublonner(liste) {
  const uids = new Set(); const cles = new Set();
  const gardes = []; let ecartes = 0;
  for (const e of liste) {
    const doublon = (e.uid && uids.has(e.uid)) || cles.has(e.cle);
    // Un écarté garde ses clés : sa copie sous un autre identifiant reste un doublon.
    if (e.uid) uids.add(e.uid);
    cles.add(e.cle);
    if (doublon) ecartes += 1; else gardes.push(e);
  }
  return { gardes, ecartes };
}

// ── Agendas proposés (data/sorties-modeles.json) ─────────────────────────
const ID = /^[a-z0-9-]{1,60}$/;
export function lireModelesSorties(liste) {
  if (!Array.isArray(liste)) throw new Error('agendas proposés : liste attendue');
  const vus = new Set();
  return liste.map((m) => {
    if (!ID.test(m?.id ?? '') || vus.has(m.id)) throw new Error(`agenda proposé : identifiant invalide ou en double (${m?.id})`);
    const dep = m.portee?.departement;
    if (typeof dep !== 'string' || !/^(\d{2,3}|2[AB])$/.test(dep)) throw new Error(`agenda ${m.id} : département attendu`);
    const a = lireIdentifiant(m.agenda);
    if (!a.agenda) throw new Error(`agenda ${m.id} : identifiant OpenAgenda attendu`);
    const nom = typeof m.nom === 'string' ? m.nom.trim() : '';
    if (!nom || nom.length > 120) throw new Error(`agenda ${m.id} : nom de 1 à 120 caractères`);
    if (typeof m.origine !== 'string' || !m.origine.trim()) throw new Error(`agenda ${m.id} : origine attendue`);
    vus.add(m.id);
    return { id: m.id, departement: dep, agenda: a.agenda, nom, origine: m.origine.trim() };
  });
}
let cache = null;
export function modelesSorties() {
  cache ??= lireModelesSorties(JSON.parse(readFileSync(new URL('../data/sorties-modeles.json', import.meta.url), 'utf8')));
  return cache;
}
// Proposés à un territoire : ceux des départements de ses communes.
export function sortiesProposees(departements, liste = modelesSorties()) {
  const deps = new Set((departements ?? []).map((d) => String(d).trim()));
  return liste.filter((m) => deps.has(m.departement));
}

// Saisie de l’intercommunalité : identifiant (ou adresse) et nom affiché.
export function lireAgendaSortie(b = {}) {
  const a = lireIdentifiant(b.agenda ?? '');
  if (a.erreur || !a.agenda) return { erreur: a.erreur ?? 'agenda OpenAgenda : identifiant attendu' };
  const nom = typeof b.nom === 'string' ? b.nom.replace(/\s+/g, ' ').trim() : '';
  if (!nom || nom.length > 120) return { erreur: 'nom : 1 à 120 caractères' };
  return { donnees: { agenda: a.agenda, nom } };
}

// ── Tâche : lecture des agendas ──────────────────────────────────────────
// Chaque agenda est relu au plus toutes les 3 heures ; `territoire` : un seul
// territoire, tout de suite (bouton de la console).
export async function tacheSorties(pool, { fetch: f = fetch, cle = process.env.OPENAGENDA_API_KEY, maintenant = new Date(), territoire = null } = {}) {
  const { rows } = await avantContexte(pool, (q) => q.query('SELECT id, territoire_id, agenda FROM app.sorties_a_lire($1)', [territoire]));
  const resultats = [];
  for (const a of rows) {
    const echec = async (motif) => {
      await avantContexte(pool, (q) => q.query('SELECT app.sorties_echec($1, $2)', [a.id, motif]));
      resultats.push({ id: a.id, ok: false, motif });
    };
    if (!cle) { await echec('clé OpenAgenda non configurée sur la plateforme'); continue; }
    let lus;
    try {
      const evenements = await lirePages(a.agenda, cle, f);
      lus = { total: evenements.length, ...versSorties(evenements, a.agenda, maintenant) };
    } catch (e) {
      await echec(e.message);
      continue;
    }
    const { rows: [r] } = await avantContexte(pool, (q) => q.query(
      'SELECT app.sorties_importer($1, $2, $3, $4) AS gardes', [a.id, lus.total, lus.sansLieu, JSON.stringify(lus.retenus)],
    ));
    resultats.push({ id: a.id, ok: true, lus: lus.total, gardes: r.gardes, sansLieu: lus.sansLieu });
  }
  return resultats;
}
