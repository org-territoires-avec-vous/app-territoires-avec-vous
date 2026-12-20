// Petite icône de notification (badge Android) d’une commune (porteur, 19
// décembre 2026) : les trois premières lettres de son nom, découpées dans un
// rond plein. Android n’en garde que la transparence (une silhouette) : une
// image en couleur y devient un carré blanc. Dessinée ici, sans dépendance :
// lettres en traits (grille 4 × 6), anticrénelage par sur-échantillonnage, PNG
// encodé avec zlib. Aucun nom de commune dans le code : il est lu en base.
import { deflateSync, crc32 } from 'node:zlib';

const O = [[1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0]];
const P = [[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]];
const LETTRES = {
  A: [[[0, 6], [2, 0], [4, 6]], [[0.7, 4], [3.3, 4]]],
  B: [[[0, 3], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3]]],
  C: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5]]],
  D: [[[0, 0], [0, 6], [2.5, 6], [4, 4.5], [4, 1.5], [2.5, 0], [0, 0]]],
  E: [[[4, 0], [0, 0], [0, 6], [4, 6]], [[0, 3], [3, 3]]],
  F: [[[4, 0], [0, 0], [0, 6]], [[0, 3], [3, 3]]],
  G: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 5], [1, 6], [3, 6], [4, 5], [4, 3], [2.5, 3]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  I: [[[2, 0], [2, 6]], [[1, 0], [3, 0]], [[1, 6], [3, 6]]],
  J: [[[4, 0], [4, 5], [3, 6], [1, 6], [0, 5]]],
  K: [[[0, 0], [0, 6]], [[4, 0], [0, 3.5]], [[1.3, 2.6], [4, 6]]],
  L: [[[0, 0], [0, 6], [4, 6]]],
  M: [[[0, 6], [0, 0], [2, 3.5], [4, 0], [4, 6]]],
  N: [[[0, 6], [0, 0], [4, 6], [4, 0]]],
  O: [O],
  P: [P],
  Q: [O, [[2.5, 4.5], [4, 6]]],
  R: [P, [[2, 3], [4, 6]]],
  S: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 2], [1, 3], [3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
  T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
  U: [[[0, 0], [0, 5], [1, 6], [3, 6], [4, 5], [4, 0]]],
  V: [[[0, 0], [2, 6], [4, 0]]],
  W: [[[0, 0], [1, 6], [2, 2.5], [3, 6], [4, 0]]],
  X: [[[0, 0], [4, 6]], [[4, 0], [0, 6]]],
  Y: [[[0, 0], [2, 3], [4, 0]], [[2, 3], [2, 6]]],
  Z: [[[0, 0], [4, 0], [0, 6], [4, 6]]],
};

// « Meung-sur-Loire » → « MEU » ; « Mézières-lez-Cléry » → « MEZ ».
export const initiales = (nom) => String(nom ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3);

function distanceSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax; const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function badgePng(nom, taille = 96) {
  const texte = initiales(nom);
  const ecart = 1.6;
  const largeurTexte = texte.length ? texte.length * 4 + (texte.length - 1) * ecart : 0;
  const u = texte.length ? Math.min((taille * 0.72) / largeurTexte, (taille * 0.46) / 6) : 1;
  const x0 = (taille - largeurTexte * u) / 2; const y0 = (taille - 6 * u) / 2;
  const traits = [...texte].flatMap((l, i) => (LETTRES[l] ?? []).flatMap((ligne) => ligne.slice(1).map((b, k) => [ligne[k], b]))
    .map(([a, b]) => [[x0 + (a[0] + i * (4 + ecart)) * u, y0 + a[1] * u], [x0 + (b[0] + i * (4 + ecart)) * u, y0 + b[1] * u]]));
  const demi = 0.7 * u; const r = taille / 2 - 1; const c = taille / 2;
  const N = 4; // sur-échantillonnage 4 × 4
  const lignes = Buffer.alloc(taille * (taille * 4 + 1));
  for (let y = 0; y < taille; y++) {
    const o = y * (taille * 4 + 1);
    lignes[o] = 0;
    for (let x = 0; x < taille; x++) {
      let plein = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const px = x + (sx + 0.5) / N; const py = y + (sy + 0.5) / N;
          if (Math.hypot(px - c, py - c) > r) continue;
          if (traits.some(([a, b]) => distanceSegment(px, py, a, b) <= demi)) continue;
          plein++;
        }
      }
      const i = o + 1 + x * 4;
      lignes[i] = 255; lignes[i + 1] = 255; lignes[i + 2] = 255; lignes[i + 3] = Math.round((plein / (N * N)) * 255);
    }
  }
  const morceau = (type, donnees) => {
    const t = Buffer.from(type, 'ascii');
    const l = Buffer.alloc(4); l.writeUInt32BE(donnees.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, donnees])));
    return Buffer.concat([l, t, donnees, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(taille, 0); ihdr.writeUInt32BE(taille, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), morceau('IHDR', ihdr), morceau('IDAT', deflateSync(lignes)), morceau('IEND', Buffer.alloc(0))]);
}
