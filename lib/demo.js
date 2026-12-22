// Jeu de démonstration de la recette (scripts/donnees-demo.js) : ce que le
// script et le démarrage du service partagent.
//
// Les photos des actualités de démonstration (data/demo/*.jpg, illustrations
// fabriquées, aucune personne réelle) ne peuvent être envoyées que par le
// service : lui seul détient les clés du stockage. Au démarrage en recette,
// attacherPhotosDemo() rattache une photo à chaque actualité de démonstration
// qui n’en a pas (objet envoyé s’il manque, média, publication) — rejouable.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { prefixeCommune, prefixeTerritoire } from './fichiers.js';

// Identifiant stable dérivé d’une clé (UUID de version 4) : rejouer ne duplique rien.
export const idDemo = (cle) => {
  const h = createHash('md5').update(`demo:${cle}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export const JEUX_DEMO = ['A', 'B', 'C'];
const RANGS = [...Array(10).keys()];

// Les communes de démonstration (ouvertes, fictives), une par jeu. Un jeu déjà
// écrit RESTE à sa commune : ouvrir une commune de plus ne redistribue rien
// (les identifiants dépendent du jeu, la nouvelle venue n’aurait rien reçu).
export async function communesDemo(q) {
  const { rows } = await q.query(
    `SELECT c.id, c.territoire_id, c.nom, c.latitude::float8 AS lat, c.longitude::float8 AS lon
       FROM commune c JOIN territoire t ON t.id = c.territoire_id
      WHERE c.statut IN ('active', 'en_arrivee') AND c.fictive AND t.fictif
      ORDER BY c.statut, c.nom`,
  );
  const tenu = new Map();
  for (const jeu of JEUX_DEMO) {
    const { rows: [p] } = await q.query(
      'SELECT commune_id FROM publication WHERE id = ANY($1::uuid[]) AND commune_id IS NOT NULL LIMIT 1',
      [RANGS.flatMap((i) => [idDemo(`actu:${jeu}:${i}`), idDemo(`evt:${jeu}:${i}`)])],
    );
    if (p) tenu.set(jeu, p.commune_id);
  }
  const pourvues = new Set(tenu.values());
  const attente = rows.filter((c) => !pourvues.has(c.id));
  return JEUX_DEMO.flatMap((jeu) => {
    const c = tenu.has(jeu) ? rows.find((x) => x.id === tenu.get(jeu)) : attente.shift();
    return c ? [{ ...c, jeu }] : [];
  });
}

// Photo de chaque actualité de démonstration : [jeu, rang] → texte alternatif.
export const PHOTOS_DEMO = {
  'A-0': 'Illustration : barrières de chantier, ouvrier et engin de travaux',
  'A-1': 'Illustration : mairie, cadenas et calendrier',
  'A-2': 'Illustration : colis de Noël et sapin',
  'A-3': 'Illustration : sapins et symbole du recyclage',
  'B-0': 'Illustration : bureau de poste, lettre et colis',
  'B-1': 'Illustration : arbres, scie et tracteur',
  'B-2': 'Illustration : urne, drapeau français et bulletin',
  'C-0': 'Illustration : pain, fromage, carottes et pomme',
  'C-1': 'Illustration : violon, notes de musique, église et trompette',
  'C-2': 'Illustration : vélo, panneau d’école, arbre et école',
  'T-0': 'Illustration : poubelle, calendrier et camion de collecte',
  'T-1': 'Illustration : camion, flocon, recyclage et horloge',
  'T-2': 'Illustration : livres, cotillons et ballon',
};

export async function attacherPhotosDemo(q, stockage, { dossier = new URL('../data/demo/', import.meta.url), f = fetch } = {}) {
  const { rows: [{ env }] } = await q.query('SELECT app.environnement() AS env');
  if (env !== 'recette') return 0;
  const communes = await communesDemo(q);
  if (!communes.length) return 0;
  const cibles = [
    ...communes.map((c) => ({ jeu: c.jeu, commune: c.id, territoire: c.territoire_id })),
    { jeu: 'T', commune: null, territoire: communes[0].territoire_id },
  ];
  let n = 0;
  for (const cible of cibles) {
    const prefixe = cible.commune ? await prefixeCommune(q, cible.commune) : await prefixeTerritoire(q, cible.territoire);
    for (const [code, alt] of Object.entries(PHOTOS_DEMO)) {
      const [jeu, rang] = code.split('-');
      if (jeu !== cible.jeu) continue;
      const pub = idDemo(`actu:${jeu}:${rang}`);
      const { rows: [p] } = await q.query("SELECT id FROM publication WHERE id = $1 AND photos = '{}'", [pub]);
      if (!p) continue;
      const cle = `${prefixe}publication/${idDemo(`photo:${code}`)}.jpg`;
      const octets = await readFile(new URL(`actu-${code}.jpg`, dossier));
      if (!(await stockage.decrire(cle))) {
        const { url, en_tetes } = stockage.urlEnvoi(cle, { type: 'image/jpeg', prive: false });
        const r = await f(url, { method: 'PUT', headers: en_tetes, body: octets, signal: AbortSignal.timeout(30_000) });
        if (!r.ok) throw new Error(`photo ${code} : envoi ${r.status}`);
      }
      const media = idDemo(`media:${code}`);
      await q.query(
        `INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive, texte_alt)
         VALUES ($1, $2, $3, $4, 'image/jpeg', $5, false, $6) ON CONFLICT (id) DO NOTHING`,
        [media, cible.territoire, cible.commune, cle, octets.length, alt],
      );
      await q.query("UPDATE publication SET photos = ARRAY[$2::uuid] WHERE id = $1 AND photos = '{}'", [pub, media]);
      n += 1;
    }
  }
  return n;
}
