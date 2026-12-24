// Grille d’accueil de la commune (BF-26, BF-16 ; T12).
//
// Sans ligne `tuile` pour la commune : la grille par défaut du référentiel
// (identique partout). Dès que la mairie la modifie, la commune a ses propres
// lignes, remplacées en bloc à chaque enregistrement (ordre = position).
// Les tuiles par défaut sont TOUJOURS dans la grille d’une commune : la mairie
// les masque, elle ne les retire ni ne les « ajoute » (choix du porteur du
// 13 décembre 2026). Une tuile par défaut absente d’une grille enregistrée y
// est remise, visible, à la fin de sa catégorie.
// Catégories (décision 0087) : une tuile de la plateforme a la sienne (référentiel),
// un lien externe celle que choisit la mairie. La grille est enregistrée
// catégorie par catégorie : l’ordre des catégories est celui de leur 1ʳᵉ tuile.
import { RUBRIQUES } from './pages.js';

const MAX_TUILES = 24;
// Pictogrammes proposés pour un lien externe (décision 0041) : liste fermée.
export const ICONES_LIENS = ['🔗', '🌐', '📘', '📷', '▶️', '📰', '🏫', '🚌', '🏥', '📚', '⚽', '🎭', '🛒', '🗺️', '♻️', '💼'];

export async function grille(q, communeId, { visiblesSeulement = false } = {}) {
  const { rows } = await q.query(
    `SELECT t.id, t.module, coalesce(t.libelle, m.libelle) AS libelle, coalesce(t.icone, m.icone) AS icone,
            t.url, t.image_media, i.cle_objet AS image_cle, m.ancre,
            coalesce(t.rubrique, m.rubrique, 'liens') AS rubrique, m.sous_titre, m.teinte, coalesce(m.par_defaut, false) AS par_defaut, t.visible, t.ordre
       FROM tuile t LEFT JOIN module m ON m.code = t.module
       LEFT JOIN media i ON i.id = t.image_media AND i.commune_id = t.commune_id AND NOT i.prive
      WHERE t.commune_id = $1 AND t.zone = 'accueil' ORDER BY t.ordre`, [communeId],
  );
  const tuiles = rows.length ? rows : (await q.query(
    `SELECT NULL::uuid AS id, code AS module, libelle, icone, NULL::text AS url, NULL::uuid AS image_media, NULL::text AS image_cle, ancre, rubrique, sous_titre, teinte, par_defaut, true AS visible, ordre_defaut AS ordre
       FROM module WHERE par_defaut ORDER BY ordre_defaut`,
  )).rows;
  return { personnalisee: rows.length > 0, tuiles: visiblesSeulement ? tuiles.filter((t) => t.visible) : tuiles };
}

// Codes des tuiles par défaut, dans l’ordre du référentiel.
export async function modulesParDefaut(q) {
  return (await q.query('SELECT code FROM module WHERE par_defaut ORDER BY ordre_defaut')).rows.map((r) => r.code);
}

// Console : la grille de la commune, complétée des tuiles par défaut qui y
// manqueraient (visibles, à la fin). ⚠️ Jamais côté habitant : la RLS lui cache
// les tuiles masquées, qu’on remettrait alors visibles.
export async function grilleComplete(q, communeId) {
  const g = await grille(q, communeId);
  if (!g.personnalisee) return g;
  const { rows } = await q.query(
    `SELECT NULL::uuid AS id, code AS module, libelle, icone, NULL::text AS url, NULL::uuid AS image_media, NULL::text AS image_cle, ancre, rubrique, sous_titre, teinte, par_defaut, true AS visible, NULL::int AS ordre
       FROM module WHERE par_defaut AND NOT (code = ANY($1)) ORDER BY ordre_defaut`,
    [g.tuiles.map((t) => t.module).filter(Boolean)],
  );
  return { ...g, tuiles: [...g.tuiles, ...rows] };
}

// Regroupe par catégorie, sans changer l’ordre dans une catégorie ; les
// catégories suivent l’ordre de leur première tuile.
export function parCategorie(tuiles) {
  const groupes = new Map();
  for (const t of tuiles) {
    if (!groupes.has(t.rubrique)) groupes.set(t.rubrique, []);
    groupes.get(t.rubrique).push(t);
  }
  return [...groupes.values()].flat();
}

// Valide la grille envoyée par la mairie : modules connus et sans doublon,
// tuile externe = libellé + adresse https, catégorie, pictogramme de la liste ou
// logo envoyé. `modulesConnus` : Map code → catégorie du référentiel.
export function lireGrille(liste, modulesConnus, parDefaut = []) {
  if (!Array.isArray(liste) || liste.length === 0 || liste.length > MAX_TUILES) return { erreur: `1 à ${MAX_TUILES} tuiles attendues` };
  const vus = new Set();
  const tuiles = [];
  for (const t of liste) {
    const visible = t.visible === undefined ? true : t.visible;
    if (typeof visible !== 'boolean') return { erreur: 'visible : oui ou non' };
    if (t.module !== undefined && t.module !== null) {
      if (!modulesConnus.has(t.module)) return { erreur: `module inconnu : ${t.module}` };
      if (vus.has(t.module)) return { erreur: `module en double : ${t.module}` };
      vus.add(t.module);
      tuiles.push({ module: t.module, libelle: null, url: null, icone: null, image_media: null, rubrique: modulesConnus.get(t.module) ?? 'liens', visible });
    } else {
      const libelle = typeof t.libelle === 'string' ? t.libelle.trim() : '';
      const url = typeof t.url === 'string' ? t.url.trim() : '';
      if (!libelle || libelle.length > 40 || !/^https:\/\/\S{1,500}$/.test(url)) return { erreur: 'tuile externe : libellé (40) et adresse https' };
      const icone = t.icone ?? null;
      if (icone !== null && !ICONES_LIENS.includes(icone)) return { erreur: 'tuile externe : pictogramme inconnu' };
      const image = t.image_media ?? null;
      if (image !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(image))) return { erreur: 'tuile externe : logo invalide' };
      const rubrique = t.rubrique ?? 'liens';
      if (!RUBRIQUES.includes(rubrique)) return { erreur: 'tuile externe : catégorie inconnue' };
      tuiles.push({ module: null, libelle, url, icone, image_media: image, rubrique, visible });
    }
  }
  // Une grille entièrement masquée ne se distinguerait pas, côté habitant, d’une
  // grille jamais personnalisée (la RLS cache les tuiles masquées).
  if (!tuiles.some((t) => t.visible)) return { erreur: 'au moins une tuile visible' };
  for (const code of parDefaut) {
    if (!vus.has(code)) tuiles.push({ module: code, libelle: null, url: null, icone: null, image_media: null, rubrique: modulesConnus.get(code) ?? 'liens', visible: true });
  }
  if (tuiles.length > MAX_TUILES) return { erreur: `${MAX_TUILES} tuiles au plus, tuiles par défaut comprises` };
  return { tuiles: parCategorie(tuiles) };
}

export async function remplacerGrille(q, admin, tuiles) {
  await q.query(`DELETE FROM tuile WHERE commune_id = $1 AND zone = 'accueil'`, [admin.commune_id]);
  for (const [i, t] of tuiles.entries()) {
    await q.query(
      `INSERT INTO tuile (territoire_id, commune_id, module, libelle, url, icone, image_media, rubrique, zone, ordre, visible)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'accueil', $9, $10)`,
      [admin.territoire_id, admin.commune_id, t.module, t.libelle, t.url, t.icone, t.image_media, t.module ? null : t.rubrique, i + 1, t.visible],
    );
  }
}
