// Préremplissage de la fiche commune (T10). Deux temps :
//   1. interroger() — HORS transaction : les sources réseau (lentes, faillibles) ;
//   2. ecrireFiche(q, …) — DANS la transaction de l’appelant (intervention).
// Une source en échec n’empêche rien : elle est nommée dans le rapport.
import { LIBELLES } from './sources-fiche.js';

// Champs que le préremplissage peut écrire.
export const CHAMPS = {
  adresse_mairie: { json: false }, telephone: { json: false }, email: { json: false }, site_internet: { json: false },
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

// Saisie par la mairie (console, décision 0036) : les champs envoyés sont
// écrits tels quels et passent « saisis » — un préremplissage ne les écrase plus.
const TEL = /^[+0-9 .()-]{6,30}$/;
const MEL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]+$/;
const HEURE = /^([01]\d|2[0-3]):[0-5]\d$/;
const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
export const CHAMPS_SAISIS = ['adresse_mairie', 'telephone', 'email', 'site_internet', 'horaires'];
export function lireSaisie(b = {}) {
  const v = {};
  const texteOuNul = (x, max) => (x === null || x === '' ? null : typeof x === 'string' && x.trim().length <= max ? x.trim() : undefined);
  if ('adresse_mairie' in b) { v.adresse_mairie = texteOuNul(b.adresse_mairie, 300); if (v.adresse_mairie === undefined) return { erreur: 'adresse : 300 caractères au plus' }; }
  if ('telephone' in b) { v.telephone = texteOuNul(b.telephone, 30); if (v.telephone === undefined || (v.telephone && !TEL.test(v.telephone))) return { erreur: 'téléphone invalide' }; }
  if ('email' in b) { v.email = texteOuNul(b.email, 254); if (v.email === undefined || (v.email && !MEL.test(v.email))) return { erreur: 'e-mail invalide' }; }
  // Site de la mairie : sa page « associations » alimente l’annuaire (décision 0068).
  if ('site_internet' in b) { v.site_internet = texteOuNul(b.site_internet, 500); if (v.site_internet === undefined || (v.site_internet && !/^https:\/\/[^\s]+$/.test(v.site_internet))) return { erreur: 'site : adresse en https attendue' }; }
  if ('horaires' in b) {
    const h = b.horaires;
    const ok = Array.isArray(h) && h.length <= 14 && h.every((x) => JOURS.includes(String(x?.du).toLowerCase())
      && (x.au === undefined || JOURS.includes(String(x.au).toLowerCase()))
      && Array.isArray(x.plages) && x.plages.length >= 1 && x.plages.length <= 4
      && x.plages.every((p) => HEURE.test(p?.debut) && HEURE.test(p?.fin) && p.debut < p.fin)
      && (x.commentaire === undefined || (typeof x.commentaire === 'string' && x.commentaire.length <= 100)));
    if (!ok) return { erreur: 'horaires : [{ du, au, plages: [{ debut, fin }] }] attendus (HH:MM)' };
    v.horaires = !h.length ? null : h.map((x) => ({ du: String(x.du).toLowerCase(), au: String(x.au ?? x.du).toLowerCase(), plages: x.plages.map((p) => ({ debut: p.debut, fin: p.fin })), ...(x.commentaire && { commentaire: x.commentaire }) }));
  }
  if (!Object.keys(v).length) return { erreur: `champs attendus : ${CHAMPS_SAISIS.join(', ')}` };
  return { valeurs: v };
}
export async function saisirFiche(q, commune, valeurs) {
  await q.query('INSERT INTO commune_fiche (commune_id, territoire_id) VALUES ($1, $2) ON CONFLICT (commune_id) DO NOTHING', [commune.id, commune.territoire_id]);
  const { rows: [f] } = await q.query('SELECT provenance FROM commune_fiche WHERE commune_id = $1 FOR UPDATE', [commune.id]);
  const provenance = { ...f.provenance };
  const ensembles = []; const params = [commune.id];
  const maintenant = new Date().toISOString();
  for (const [k, val] of Object.entries(valeurs)) {
    if (!CHAMPS_SAISIS.includes(k)) continue; // noms de colonnes : liste fermée
    params.push(k === 'horaires' ? JSON.stringify(val) : val);
    ensembles.push(`${k} = $${params.length}`);
    // Vidé par la mairie : plus de provenance, le préremplissage pourra le reproposer.
    if (val === null) delete provenance[k];
    else provenance[k] = { source: 'mairie', libelle: 'Saisie de la mairie', lu_le: maintenant, etat: 'saisie' };
  }
  params.push(JSON.stringify(provenance));
  ensembles.push(`provenance = $${params.length}`, 'maj_le = now()');
  await q.query(`UPDATE commune_fiche SET ${ensembles.join(', ')} WHERE commune_id = $1`, params);
  const { rows: [r] } = await q.query('SELECT * FROM commune_fiche WHERE commune_id = $1', [commune.id]);
  return presenterFiche(r);
}
