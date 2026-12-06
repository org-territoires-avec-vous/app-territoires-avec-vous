// Grille d’accueil de la commune (BF-26, BF-16 ; T12).
//
// Sans ligne `tuile` pour la commune : la grille par défaut du référentiel
// (identique partout). Dès que la mairie la modifie, la commune a ses propres
// lignes, remplacées en bloc à chaque enregistrement (ordre = position).
const MAX_TUILES = 18;

export async function grille(q, communeId, { visiblesSeulement = false } = {}) {
  const { rows } = await q.query(
    `SELECT t.id, t.module, coalesce(t.libelle, m.libelle) AS libelle, coalesce(t.icone, m.icone) AS icone,
            t.url, m.ancre, m.rubrique, m.sous_titre, m.teinte, t.visible, t.ordre
       FROM tuile t LEFT JOIN module m ON m.code = t.module
      WHERE t.commune_id = $1 AND t.zone = 'accueil' ORDER BY t.ordre`, [communeId],
  );
  const tuiles = rows.length ? rows : (await q.query(
    `SELECT NULL::uuid AS id, code AS module, libelle, icone, NULL::text AS url, ancre, rubrique, sous_titre, teinte, true AS visible, ordre_defaut AS ordre
       FROM module WHERE par_defaut ORDER BY ordre_defaut`,
  )).rows;
  return { personnalisee: rows.length > 0, tuiles: visiblesSeulement ? tuiles.filter((t) => t.visible) : tuiles };
}

// Valide la grille envoyée par la mairie : modules connus et sans doublon,
// tuile externe = libellé + adresse https.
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
      tuiles.push({ module: t.module, libelle: null, url: null, icone: null, visible });
    } else {
      const libelle = typeof t.libelle === 'string' ? t.libelle.trim() : '';
      const url = typeof t.url === 'string' ? t.url.trim() : '';
      if (!libelle || libelle.length > 40 || !/^https:\/\/\S{1,500}$/.test(url)) return { erreur: 'tuile externe : libellé (40) et adresse https' };
      tuiles.push({ module: null, libelle, url, icone: null, visible });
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
      `INSERT INTO tuile (territoire_id, commune_id, module, libelle, url, icone, zone, ordre, visible)
       VALUES ($1, $2, $3, $4, $5, $6, 'accueil', $7, $8)`,
      [admin.territoire_id, admin.commune_id, t.module, t.libelle, t.url, t.icone, i + 1, t.visible],
    );
  }
}
