// Conseil municipal : trombinoscope et commissions (T32, décision 0070).
// Logique sans base : validation des saisies de la mairie, ordre d’affichage,
// reprise de la liste du Répertoire national des élus (RNE).

// Rôles dans une commission, ceux de MAT (js/mat-trombi.js), dans l’ordre de
// la fiche d’un élu.
export const ROLES = {
  president: 'Présidence',
  titulaire: 'Titulaire',
  suppleant: 'Suppléance',
  delegue: 'Délégation',
  referent: 'Référent',
  membre: 'Membre',
};

// Fonction d’un élu du RNE sans fonction : vraie quel que soit l’élu, la mairie
// l’accorde si elle le souhaite (« Conseillère municipale »).
export const FONCTION_SANS_FONCTION = 'Membre du conseil municipal';

const sansAccents = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
// Clé de rapprochement d’un élu : prénom et nom sans accents, casse ni ponctuation.
export const cleElu = (prenom, nom) => sansAccents(`${prenom} ${nom}`).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Rang d’affichage : le maire, les adjoints dans leur ordre (« 1er », « 2ᵉ »,
// « deuxième »…), les conseillers délégués, puis les autres ; à rang égal, le nom.
const ORDINAUX = ['premier', 'deuxieme', 'troisieme', 'quatrieme', 'cinquieme', 'sixieme', 'septieme', 'huitieme', 'neuvieme', 'dixieme'];
export function rang(fonction) {
  const f = sansAccents(fonction).toLowerCase();
  if (/^maire\b/.test(f.trim())) return 0;
  if (/adjoint/.test(f)) {
    const n = /(\d+)/.exec(f)?.[1] ?? (ORDINAUX.findIndex((o) => f.includes(o.slice(0, -1))) + 1 || 99);
    return 1 + Math.min(Number(n), 99) / 100;
  }
  if (/delegu/.test(f)) return 2;
  return 3;
}
export const ordonner = (elus) => [...elus].sort((a, b) => rang(a.fonction) - rang(b.fonction)
  || a.nom.localeCompare(b.nom, 'fr') || a.prenom.localeCompare(b.prenom, 'fr'));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const texte = (v, max, { requis = false } = {}) => {
  if (v === null || v === undefined || v === '') return requis ? undefined : null;
  if (typeof v !== 'string') return undefined;
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t) return requis ? undefined : null;
  return t.length <= max ? t : undefined;
};

// Saisie d’un élu par la mairie. La photo (portrait + vignette) n’est acceptée
// qu’avec l’accord de l’élu, déclaré par la mairie (la base le vérifie aussi).
export function lireElu(b = {}) {
  const prenom = texte(b.prenom, 80, { requis: true });
  const nom = texte(b.nom, 80, { requis: true });
  const fonction = texte(b.fonction, 80, { requis: true });
  const delegation = texte(b.delegation, 200);
  if (!prenom || !nom) return { erreur: 'prénom et nom requis (80 caractères au plus)' };
  if (!fonction) return { erreur: 'fonction requise (80 caractères au plus)' };
  if (delegation === undefined) return { erreur: 'délégation : 200 caractères au plus' };
  const photo = b.photo_media ?? null; const vignette = b.vignette_media ?? null;
  if ((photo === null) !== (vignette === null) || ![photo, vignette].every((m) => m === null || UUID.test(String(m)))) {
    return { erreur: 'photo : portrait et vignette attendus ensemble' };
  }
  if (typeof (b.photo_accord ?? false) !== 'boolean') return { erreur: 'accord de l’élu : oui ou non' };
  const accord = b.photo_accord === true;
  if (photo && !accord) return { erreur: 'photo refusée : cochez l’accord de l’élu pour la publier' };
  return { donnees: { prenom, nom, fonction, delegation, photo_media: photo, vignette_media: vignette, photo_accord: accord } };
}

// Saisie d’une commission : son nom et ses membres, chacun avec un rôle.
export function lireCommission(b = {}, elusConnus = new Set()) {
  const nom = texte(b.nom, 150, { requis: true });
  if (!nom) return { erreur: 'nom de la commission requis (150 caractères au plus)' };
  if (!Array.isArray(b.membres) || b.membres.length > 60) return { erreur: 'membres : liste de 60 au plus' };
  const vus = new Set(); const membres = [];
  for (const m of b.membres) {
    if (!UUID.test(String(m?.elu_id)) || !elusConnus.has(m.elu_id)) return { erreur: 'membre : élu inconnu' };
    if (!Object.hasOwn(ROLES, m.role)) return { erreur: `rôle : ${Object.keys(ROLES).join(', ')}` };
    if (vus.has(m.elu_id)) return { erreur: 'un élu figure deux fois' };
    vus.add(m.elu_id);
    membres.push({ elu_id: m.elu_id, role: m.role });
  }
  return { donnees: { nom, membres } };
}

// Élus du RNE (commune_fiche.elus) à ajouter : ceux qui ne sont pas déjà dans
// la liste de la mairie (même prénom et nom). Rien n’est retiré ni modifié.
export function elusDuRne(rne, existants) {
  const deja = new Set(existants.map((e) => cleElu(e.prenom, e.nom)));
  const vus = new Set();
  const nouveaux = [];
  for (const e of Array.isArray(rne) ? rne : []) {
    const prenom = texte(e?.prenom, 80, { requis: true });
    const nom = texte(e?.nom, 80, { requis: true });
    if (!prenom || !nom) continue;
    const k = cleElu(prenom, nom);
    if (deja.has(k) || vus.has(k)) continue;
    vus.add(k);
    nouveaux.push({ prenom, nom, fonction: texte(e.fonction, 80, { requis: true }) ?? FONCTION_SANS_FONCTION });
  }
  return nouveaux;
}

// Pour l’habitant : les élus dans l’ordre, chacun avec ses commissions rangées
// par rôle — comme MAT, les commissions se lisent dans la fiche de chaque élu.
export function presenterConseil(elus, commissions, membres, urlMedia = () => null) {
  const parElu = new Map(elus.map((e) => [e.id, Object.fromEntries(Object.keys(ROLES).map((r) => [r, []]))]));
  const nomsCommission = new Map(commissions.map((c) => [c.id, c.nom]));
  for (const m of membres) parElu.get(m.elu_id)?.[m.role].push(nomsCommission.get(m.commission_id));
  for (const roles of parElu.values()) for (const l of Object.values(roles)) l.sort((a, b) => a.localeCompare(b, 'fr'));
  return {
    elus: ordonner(elus).map((e) => ({
      id: e.id, prenom: e.prenom, nom: e.nom, fonction: e.fonction, delegation: e.delegation ?? null,
      photo: e.photo_media ? urlMedia(e.photo_media) : null,
      vignette: e.vignette_media ? urlMedia(e.vignette_media) : null,
      commissions: Object.fromEntries(Object.entries(parElu.get(e.id)).filter(([, l]) => l.length)),
    })),
  };
}
