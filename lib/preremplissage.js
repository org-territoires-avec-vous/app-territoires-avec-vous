// Préremplissage de la fiche commune (T10). Deux temps :
//   1. interroger() — HORS transaction : les sources réseau (lentes, faillibles) ;
//   2. ecrireFiche(q, …) — DANS la transaction de l’appelant (intervention).
// Une source en échec n’empêche rien : elle est nommée dans le rapport.
import { LIBELLES } from './sources-fiche.js';

// Champs que le préremplissage peut écrire.
export const CHAMPS = {
  adresse_mairie: { json: false }, telephone: { json: false }, email: { json: false },
  horaires: { json: true }, elus: { json: true },
  sans_plu: { json: false }, plu_lien: { json: false }, plu_zone_mairie: { json: false },
};
const vide = (v) => v === null || v === undefined || v === false || (Array.isArray(v) && v.length === 0);

export async function interroger(sources, commune) {
  const noms = Object.keys(LIBELLES);
  const resultats = await Promise.allSettled(noms.map(async (n) => sources[n](commune)));
  const rapport = []; const champs = {};
  resultats.forEach((r, i) => {
    const source = noms[i];
    const base = { source, libelle: LIBELLES[source] };
    if (r.status === 'rejected') {
      rapport.push({
        ...base,
        etat: r.reason?.nonConfiguree ? 'non_configuree' : 'indisponible',
        detail: String(r.reason?.message ?? r.reason).slice(0, 300),
      });
      return;
    }
    const trouves = Object.entries(r.value?.champs ?? {}).filter(([k]) => k in CHAMPS);
    for (const [k, v] of trouves) champs[k] = { valeur: v, source };
    rapport.push({ ...base, etat: trouves.length ? 'ok' : 'vide', champs: trouves.map(([k]) => k) });
  });
  return { rapport, champs };
}

// Écrit ce qui peut l’être : un champ jamais rempli, ou encore « à vérifier ».
// Un champ vérifié (ou saisi) par la mairie n’est jamais écrasé.
export async function ecrireFiche(q, commune, { rapport, champs }) {
  await q.query(
    'INSERT INTO commune_fiche (commune_id, territoire_id) VALUES ($1, $2) ON CONFLICT (commune_id) DO NOTHING',
    [commune.id, commune.territoire_id],
  );
  const { rows: [f] } = await q.query('SELECT * FROM commune_fiche WHERE commune_id = $1 FOR UPDATE', [commune.id]);
  const provenance = { ...f.provenance };
  const ensembles = []; const ecrits = []; const valeurs = [commune.id];
  const maintenant = new Date().toISOString();
  for (const [k, { valeur, source }] of Object.entries(champs)) {
    if (!(k in CHAMPS)) continue; // noms de colonnes : liste fermée
    const p = provenance[k];
    const libre = p ? p.etat === 'a_verifier' : vide(f[k]);
    if (!libre) continue;
    valeurs.push(CHAMPS[k].json ? JSON.stringify(valeur) : valeur);
    ensembles.push(`${k} = $${valeurs.length}`);
    ecrits.push(k);
    provenance[k] = { source, libelle: LIBELLES[source], lu_le: maintenant, etat: 'a_verifier' };
  }
  valeurs.push(JSON.stringify(provenance), JSON.stringify(rapport));
  ensembles.push(`provenance = $${valeurs.length - 1}`, `sources = $${valeurs.length}`, 'prerempli_le = now()', 'maj_le = now()');
  await q.query(`UPDATE commune_fiche SET ${ensembles.join(', ')} WHERE commune_id = $1`, valeurs);
  return { ecrits, rapport };
}

// La fiche telle que la console la montre : chaque champ avec sa source et son
// état. Un champ sans valeur ni source est « indisponible » (rien d’inventé).
export function presenterFiche(f) {
  if (!f) return null;
  const champs = Object.fromEntries(Object.keys(CHAMPS).map((k) => {
    const p = f.provenance?.[k];
    const absent = vide(f[k]) && !p;
    return [k, {
      valeur: absent ? null : f[k],
      source: p?.libelle ?? null,
      lu_le: p?.lu_le ?? null,
      etat: p?.etat ?? (absent ? 'indisponible' : 'saisie'),
    }];
  }));
  return { commune_id: f.commune_id, champs, sources: f.sources, prerempli_le: f.prerempli_le, verifiee_le: f.verifiee_le };
}

// Validation par la mairie : les champs nommés passent « vérifiés ».
export async function validerChamps(q, communeId, noms) {
  const { rows: [f] } = await q.query('SELECT provenance FROM commune_fiche WHERE commune_id = $1 FOR UPDATE', [communeId]);
  if (!f) return null;
  const provenance = { ...f.provenance };
  const valides = [];
  for (const k of noms) {
    if (provenance[k]?.etat !== 'a_verifier') continue;
    provenance[k] = { ...provenance[k], etat: 'verifiee', verifie_le: new Date().toISOString() };
    valides.push(k);
  }
  const reste = Object.values(provenance).some((p) => p.etat === 'a_verifier');
  await q.query(
    `UPDATE commune_fiche SET provenance = $2, maj_le = now(),
            verifiee_le = CASE WHEN $3 THEN verifiee_le ELSE now() END WHERE commune_id = $1`,
    [communeId, JSON.stringify(provenance), reste],
  );
  return { valides, reste_a_verifier: reste };
}
