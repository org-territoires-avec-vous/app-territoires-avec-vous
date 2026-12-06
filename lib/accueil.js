// Grille d’accueil de la commune (BF-26, BF-16 ; T12).
//
// Sans ligne `tuile` pour la commune : la grille par défaut du référentiel
// (identique partout). Dès que la mairie la modifie, la commune a ses propres
// lignes, remplacées en bloc à chaque enregistrement (ordre = position).
const MAX_TUILES = 18;
// Pictogrammes proposés pour un lien externe (décision 0041) : liste fermée.
export const ICONES_LIENS = ['🔗', '🌐', '📘', '📷', '▶️', '📰', '🏫', '🚌', '🏥', '📚', '⚽', '🎭', '🛒', '🗺️', '♻️', '💼'];

export async function grille(q, communeId, { visiblesSeulement = false } = {}) {
  const { rows } = await q.query(
    `SELECT t.id, t.module, coalesce(t.libelle, m.libelle) AS libelle, coalesce(t.icone, m.icone) AS icone,
            t.url, t.image_media, i.cle_objet AS image_cle, m.ancre, m.rubrique, m.sous_titre, m.teinte, t.visible, t.ordre
       FROM tuile t LEFT JOIN module m ON m.code = t.module
       LEFT JOIN media i ON i.id = t.image_media AND i.commune_id = t.commune_id AND NOT i.prive
      WHERE t.commune_id = $1 AND t.zone = 'accueil' ORDER BY t.ordre`, [communeId],
  );
  const tuiles = rows.length ? rows : (await q.query(
    `SELECT NULL::uuid AS id, code AS module, libelle, icone, NULL::text AS url, NULL::uuid AS image_media, NULL::text AS image_cle, ancre, rubrique, sous_titre, teinte, true AS visible, ordre_defaut AS ordre
       FROM module WHERE par_defaut ORDER BY ordre_defaut`,
  )).rows;
  return { personnalisee: rows.length > 0, tuiles: visiblesSeulement ? tuiles.filter((t) => t.visible) : tuiles };
}

// Valide la grille envoyée par la mairie : modules connus et sans doublon,
// tuile externe = libellé + adresse https, pictogramme de la liste ou logo envoyé.
export function lireGrille(liste, modulesConnus) {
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
      tuiles.push({ module: t.module, libelle: null, url: null, icone: null, image_media: null, visible });
    } else {
      const libelle = typeof t.libelle === 'string' ? t.libelle.trim() : '';
      const url = typeof t.url === 'string' ? t.url.trim() : '';
      if (!libelle || libelle.length > 40 || !/^https:\/\/\S{1,500}$/.test(url)) return { erreur: 'tuile externe : libellé (40) et adresse https' };
      const icone = t.icone ?? null;
      if (icone !== null && !ICONES_LIENS.includes(icone)) return { erreur: 'tuile externe : pictogramme inconnu' };
      const image = t.image_media ?? null;
      if (image !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(image))) return { erreur: 'tuile externe : logo invalide' };
      tuiles.push({ module: null, libelle, url, icone, image_media: image, visible });
    }
  }
  // Une grille entièrement masquée ne se distinguerait pas, côté habitant, d’une
  // grille jamais personnalisée (la RLS cache les tuiles masquées).
  if (!tuiles.some((t) => t.visible)) return { erreur: 'au moins une tuile visible' };
  return { tuiles };
}

export async function remplacerGrille(q, admin, tuiles) {
  await q.query(`DELETE FROM tuile WHERE commune_id = $1 AND zone = 'accueil'`, [admin.commune_id]);
  for (const [i, t] of tuiles.entries()) {
    await q.query(
      `INSERT INTO tuile (territoire_id, commune_id, module, libelle, url, icone, image_media, zone, ordre, visible)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'accueil', $8, $9)`,
      [admin.territoire_id, admin.commune_id, t.module, t.libelle, t.url, t.icone, t.image_media, i + 1, t.visible],
    );
  }
}
