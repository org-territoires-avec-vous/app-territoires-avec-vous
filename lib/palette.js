// Palette fermée des communes (décision 0011, BF-20, T09).
//
// Chaque couleur est livrée avec ses déclinaisons claire et sombre :
//   principale      fond des bandeaux et boutons ;
//   sur_principale  texte posé sur la principale ;
//   texte           couleur d’accent pour du texte sur le fond de page ;
//   fond            fond de page.
// Contrastes exigés (WCAG 2.1, RGAA 3.2/3.3), vérifiés en CI (tests/palette.test.js) :
//   texte / fond ≥ 4,5 ; sur_principale / principale ≥ 4,5 ; principale / fond ≥ 3.
// La migration 0008 insère exactement ces valeurs (vérifié par tests/db/identite.test.js).
const CLAIR = { fond: '#ffffff', sur_principale: '#ffffff' };
const SOMBRE = { fond: '#121212', sur_principale: '#121212' };

const couleur = (code, libelle, clair, sombre) => ({
  code,
  libelle,
  jetons: {
    principale: clair, sur_principale: CLAIR.sur_principale, texte: clair, fond: CLAIR.fond,
    sombre: { principale: sombre, sur_principale: SOMBRE.sur_principale, texte: sombre, fond: SOMBRE.fond },
  },
});

export const PALETTE = [
  couleur('bleu', 'Bleu', '#1d4ed8', '#93c5fd'),
  couleur('ciel', 'Bleu ciel', '#0369a1', '#7dd3fc'),
  couleur('sarcelle', 'Bleu-vert', '#0f766e', '#5eead4'),
  couleur('vert', 'Vert', '#047857', '#6ee7b7'),
  couleur('olive', 'Vert olive', '#4d7c0f', '#bef264'),
  couleur('brun', 'Brun', '#92400e', '#fcd34d'),
  couleur('orange', 'Orange brûlé', '#c2410c', '#fdba74'),
  couleur('rouge', 'Rouge', '#b91c1c', '#fca5a5'),
  couleur('bordeaux', 'Bordeaux', '#9f1239', '#fda4af'),
  couleur('prune', 'Prune', '#86198f', '#f0abfc'),
  couleur('violet', 'Violet', '#6d28d9', '#c4b5fd'),
  couleur('ardoise', 'Ardoise', '#334155', '#cbd5e1'),
];

// Contraste WCAG entre deux couleurs #rrggbb.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contraste(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

export const HEX = /^#[0-9a-f]{6}$/;
