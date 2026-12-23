// Logos des communes en RECETTE (décision 0086) : relevés sur les sites des
// mairies, détourés, dans data/logos-recette/ (<slug>.png et <slug>-icone.png).
// Posés au démarrage par le service, seul détenteur des clés du stockage.
// Jamais par-dessus un logo ou une icône existants ; un logo retiré par la mairie
// ne revient pas (le média, à l’identifiant déterministe, existe déjà).
import { readdir, readFile } from 'node:fs/promises';
import { prefixeCommune } from './fichiers.js';
import { envoyerObjet, idDemo } from './demo.js';

const PETITS_MOTS = new Set(['la', 'le', 'les', 'lez', 'en', 'sur', 'aux', 'des', 'de', 'du']);

// Nom sous l’icône (12 caractères au plus, contrainte de la base) : mots entiers.
export function nomCourt(nom) {
  if (nom.length <= 12) return nom;
  const mots = nom.replace(/^Saint([- ])/, 'St$1').split(/([- ])/);
  let court = mots[0];
  for (let i = 1; i < mots.length && (court + mots[i] + mots[i + 1]).length <= 12; i += 2) court += mots[i] + mots[i + 1];
  const garde = court.split(/([- ])/);
  while (garde.length > 2 && PETITS_MOTS.has(garde.at(-1).toLowerCase())) garde.splice(-2);
  return garde.join('').slice(0, 12);
}

export async function installerLogosRecette(q, stockage, {
  dossier = new URL('../data/logos-recette/', import.meta.url), f = fetch, journal = console.error,
} = {}) {
  const { rows: [{ env }] } = await q.query('SELECT app.environnement() AS env');
  if (env !== 'recette') return [];
  const slugs = (await readdir(dossier)).filter((n) => n.endsWith('-icone.png')).map((n) => n.slice(0, -'-icone.png'.length));
  const { rows: communes } = await q.query(
    `SELECT c.id, c.territoire_id, c.nom, c.slug
       FROM commune c JOIN territoire t ON t.id = c.territoire_id LEFT JOIN commune_identite i ON i.commune_id = c.id
      WHERE c.slug = ANY($1) AND c.fictive AND t.fictif AND i.logo_media IS NULL AND i.icone_media IS NULL ORDER BY c.nom`, [slugs],
  );
  const poses = [];
  for (const c of communes) {
    const logo = idDemo(`logo:${c.slug}`);
    const icone = idDemo(`icone:${c.slug}`);
    if ((await q.query('SELECT 1 FROM media WHERE id = $1', [logo])).rowCount) continue;
    const prefixe = await prefixeCommune(q, c.id);
    const fichiers = [];
    try {
      for (const [id, nom, alt] of [[logo, `${c.slug}.png`, `Logo de ${c.nom}`], [icone, `${c.slug}-icone.png`, `Icône de ${c.nom}`]]) {
        const octets = await readFile(new URL(nom, dossier));
        const cle = `${prefixe}identite/${id}.png`;
        await envoyerObjet(stockage, cle, octets, 'image/png', f);
        fichiers.push([id, cle, octets.length, alt]);
      }
    } catch (e) {
      journal(`logo de ${c.nom} : ${e.message}`); // retenté au prochain démarrage
      continue;
    }
    for (const [id, cle, taille, alt] of fichiers) {
      await q.query(
        `INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive, texte_alt)
         VALUES ($1, $2, $3, $4, 'image/png', $5, false, $6)`, [id, c.territoire_id, c.id, cle, taille, alt],
      );
    }
    // Identité absente : mêmes noms que l’application affiche sans elle.
    await q.query(
      `INSERT INTO commune_identite (commune_id, territoire_id, nom_app, nom_court, palette, logo_media, icone_media)
       VALUES ($1, $2, $3, $4, (SELECT code FROM palette_couleur ORDER BY (code LIKE 'bleu%') DESC, code LIMIT 1), $5, $6)
       ON CONFLICT (commune_id) DO UPDATE SET logo_media = EXCLUDED.logo_media, icone_media = EXCLUDED.icone_media, maj_le = now()`,
      [c.id, c.territoire_id, `${c.nom} Avec Toi`, nomCourt(c.nom), logo, icone],
    );
    poses.push(c.nom);
  }
  return poses;
}
