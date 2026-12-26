// Jeu de démonstration de la recette (scripts/donnees-demo.js) : ce que le
// script et le démarrage du service partagent.
//
// Les photos des actualités et des objets trouvés de démonstration (data/demo/*.jpg, illustrations
// fabriquées, aucune personne réelle) ne peuvent être envoyées que par le
// service : lui seul détient les clés du stockage. Au démarrage en recette,
// attacherPhotosDemo() rattache une photo à chaque actualité et objet trouvé de
// démonstration qui n’en a pas (fichier envoyé s’il manque, média, ligne) — rejouable.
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

// Toutes les communes ouvertes et fictives. Trois d’entre elles tiennent un jeu
// écrit pour elles (`jeu` : A, B ou C) ; un jeu déjà écrit RESTE à sa commune,
// ouvrir une commune de plus ne redistribue rien. Les autres (`jeu` : null)
// reçoivent un tirage stable dans le fonds commun des trois jeux (piocher).
export async function communesDemo(q) {
  const { rows } = await q.query(
    `SELECT c.id, c.slug, c.territoire_id, c.nom, c.latitude::float8 AS lat, c.longitude::float8 AS lon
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
  for (const jeu of JEUX_DEMO) {
    if (!tenu.has(jeu) && attente.length) tenu.set(jeu, attente.shift().id);
  }
  const jeuDe = new Map([...tenu].map(([jeu, id]) => [id, jeu]));
  return rows.map((c) => ({ ...c, jeu: jeuDe.get(c.id) ?? null }));
}

// Nombre stable tiré d’une clé, de 0 à n - 1.
export const hasard = (cle, n) => createHash('md5').update(cle).digest().readUInt32BE(0) % n;

// k éléments d’une liste, choisis selon la commune : même tirage à chaque passage.
export const piocher = (slug, codes, k) => [...codes]
  .sort((a, b) => hasard(`${slug}:${a}`, 2 ** 32) - hasard(`${slug}:${b}`, 2 ** 32)).slice(0, k);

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

// Actualités de démonstration possibles, et la photo de chacune. L’identifiant
// porte le code de la photo : pas besoin de refaire le tirage pour la retrouver.
export async function actusDemo(q) {
  const { rows } = await q.query('SELECT c.slug FROM commune c JOIN territoire t ON t.id = c.territoire_id WHERE c.fictive AND t.fictif');
  const codes = Object.keys(PHOTOS_DEMO);
  return [
    ...codes.map((code) => ({ id: idDemo(`actu:${code.replace('-', ':')}`), code, media: idDemo(`media:${code}`) })),
    ...rows.flatMap(({ slug }) => codes.filter((code) => !code.startsWith('T'))
      .map((code) => ({ id: idDemo(`actu:${slug}:${code}`), code, media: idDemo(`media:${slug}:${code}`) }))),
  ];
}

// Envoi d’un objet public au stockage, s’il n’y est pas déjà.
export async function envoyerObjet(stockage, cle, octets, type, f = fetch) {
  if (await stockage.decrire(cle)) return;
  const { url, en_tetes } = stockage.urlEnvoi(cle, { type, prive: false });
  const r = await f(url, { method: 'PUT', headers: en_tetes, body: octets, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`envoi ${r.status}`);
}

// Illustration de chaque objet trouvé de démonstration (data/demo/objet-*.jpg).
export const PHOTOS_OBJETS_DEMO = {
  'A-0': 'Illustration : trousseau de clés', 'A-1': 'Illustration : vélo', 'A-2': 'Illustration : paire de lunettes', 'A-3': 'Illustration : téléphone portable',
  'B-0': 'Illustration : lapin en peluche', 'B-1': 'Illustration : parapluie', 'B-2': 'Illustration : clé et voiture', 'B-3': 'Illustration : sac à dos',
  'C-0': 'Illustration : montre', 'C-1': 'Illustration : casque de vélo', 'C-2': 'Illustration : écharpe', 'C-3': 'Illustration : boucle d’oreille',
};
// Mêmes clés que scripts/donnees-demo.js (« objet:A:0 », « objet:<slug>:A-0 »).
export async function objetsDemo(q) {
  const { rows } = await q.query('SELECT c.slug FROM commune c JOIN territoire t ON t.id = c.territoire_id WHERE c.fictive AND t.fictif');
  const codes = Object.keys(PHOTOS_OBJETS_DEMO);
  return [
    ...codes.map((code) => ({ id: idDemo(`objet:${code.replace('-', ':')}`), code, media: idDemo(`media-objet:${code}`) })),
    ...rows.flatMap(({ slug }) => codes.map((code) => ({ id: idDemo(`objet:${slug}:${code}`), code, media: idDemo(`media-objet:${slug}:${code}`) }))),
  ];
}

// Ce qui reçoit une photo : les lignes sans photo, le nom du fichier, la clé
// dans le stockage, le texte alternatif, et comment la rattacher.
const GENRES = [
  {
    connus: actusDemo, fichier: 'actu', usage: 'publication', graine: 'photo', alt: PHOTOS_DEMO,
    sans: "SELECT id, commune_id, territoire_id FROM publication WHERE id = ANY($1::uuid[]) AND photos = '{}'",
    poser: "UPDATE publication SET photos = ARRAY[$2::uuid] WHERE id = $1 AND photos = '{}'",
  },
  {
    connus: objetsDemo, fichier: 'objet', usage: 'objet', graine: 'photo-objet', alt: PHOTOS_OBJETS_DEMO,
    sans: 'SELECT id, commune_id, territoire_id FROM objet_trouve WHERE id = ANY($1::uuid[]) AND photo_media IS NULL AND NOT rendu',
    poser: 'UPDATE objet_trouve SET photo_media = $2 WHERE id = $1 AND photo_media IS NULL AND NOT rendu',
  },
];

// Une photo en échec n’empêche pas les autres : elle est nommée, et retentée au
// prochain démarrage. Envois par petits groupes : le service n’écoute pas encore.
export async function attacherPhotosDemo(q, stockage, {
  dossier = new URL('../data/demo/', import.meta.url), f = fetch, journal = console.error, groupe = 6,
} = {}) {
  const { rows: [{ env }] } = await q.query('SELECT app.environnement() AS env');
  if (env !== 'recette') return 0;
  const aFaire = [];
  for (const g of GENRES) {
    const connues = new Map((await g.connus(q)).map((a) => [a.id, a]));
    const { rows: sans } = await q.query(g.sans, [[...connues.keys()]]);
    for (const p of sans) {
      const prefixe = p.commune_id ? await prefixeCommune(q, p.commune_id) : await prefixeTerritoire(q, p.territoire_id);
      const { code, media } = connues.get(p.id);
      aFaire.push({ ...p, g, code, media, cle: `${prefixe}${g.usage}/${idDemo(`${g.graine}:${code}`)}.jpg` });
    }
  }
  const envoyer = async ({ g, code, cle }) => {
    const octets = await readFile(new URL(`${g.fichier}-${code}.jpg`, dossier));
    await envoyerObjet(stockage, cle, octets, 'image/jpeg', f);
    return octets.length;
  };
  let n = 0;
  for (let i = 0; i < aFaire.length; i += groupe) {
    const lot = aFaire.slice(i, i + groupe);
    const envois = await Promise.allSettled(lot.map(envoyer));
    const echecs = envois.filter((e) => e.status === 'rejected');
    for (const [j, p] of lot.entries()) {
      if (envois[j].status === 'rejected') { journal(`photo ${p.cle} : ${envois[j].reason.message}`); continue; }
      await q.query(
        `INSERT INTO media (id, territoire_id, commune_id, cle_objet, type_mime, taille_octets, prive, texte_alt)
         VALUES ($1, $2, $3, $4, 'image/jpeg', $5, false, $6) ON CONFLICT (id) DO NOTHING`,
        [p.media, p.territoire_id, p.commune_id, p.cle, envois[j].value, p.g.alt[p.code]],
      );
      await q.query(p.g.poser, [p.id, p.media]);
      n += 1;
    }
    // Tout le groupe en échec : stockage en panne, on ne retarde pas le démarrage.
    if (echecs.length === lot.length) break;
  }
  return n;
}
