// Contours des 25 communes de la CCTVL → film/donnees/communes-cctvl.json, puis
// intégration dans assemblage.html (entre les marqueurs /*COMMUNES*/ … /*FIN*/).
//
//   node film/communes-svg.js <communes-45.geojson> <communes-41.geojson> …
//
// ⚠️ La CCTVL est à CHEVAL sur deux départements : Beauce la Romaine est dans le
// Loir-et-Cher (41). Un seul fichier départemental n’a que 24 communes.
// --apercu : tolère une commune manquante pour relire l’animation ; le JSON porte
// alors `apercu: true` et rendre-video.js refuse d’en faire un MP4.
//
// Source : geo.api.gouv.fr, /departements/45/communes?format=geojson&geometry=contour
// (données de l’IGN et de l’INSEE, licence ouverte Etalab). Fichier fourni par le
// porteur le 19 décembre 2026, geo.api.gouv.fr n’étant pas joignable en dev.
//
// Pourquoi les 25 noms et pas un code : on cherche les communes par le NOM donné par
// le porteur, puis on vérifie qu’elles partagent toutes UN SEUL code d’EPCI lu dans
// les données. Un nom mal orthographié ou une commune d’une autre intercommunalité
// fait échouer le script au lieu de dessiner une carte fausse.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ici = dirname(fileURLToPath(import.meta.url));
const NOMS = ['Baccon', 'Baule', 'Beauce la Romaine', 'Beaugency', 'Binas', 'Chaingy',
  'Charsonville', 'Cléry-Saint-André', 'Coulmiers', 'Cravant', 'Dry', 'Épieds-en-Beauce',
  'Huisseau-sur-Mauves', 'Lailly-en-Val', 'Le Bardon', 'Mareau-aux-Prés', 'Messas',
  'Meung-sur-Loire', 'Mézières-lez-Cléry', 'Rozières-en-Beauce', 'Saint-Ay',
  'Saint-Laurent-des-Bois', 'Tavers', 'Villermain', 'Villorceau'];
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');

const fichiers = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const APERCU = process.argv.includes('--apercu');
const parNom = new Map();
for (const f of fichiers) for (const ft of JSON.parse(readFileSync(f, 'utf8')).features) parNom.set(norm(ft.properties.nom), ft);
const manquantes = NOMS.filter((n) => !parNom.has(norm(n)));
if (manquantes.length && !APERCU) throw new Error(`communes introuvables dans les fichiers : ${manquantes.join(', ')}`);
if (manquantes.length) console.warn(`⚠️ APERÇU sans : ${manquantes.join(', ')}`);
const choisies = NOMS.filter((n) => parNom.has(norm(n))).map((n) => parNom.get(norm(n)));
// Le fichier du Loir-et-Cher (france-geojson) ne porte pas codeEpci : on contrôle
// l’EPCI sur les communes qui l’ont, et le nombre (25) fait le reste.
const epci = new Set(choisies.map((f) => f.properties.codeEpci).filter(Boolean));
if (epci.size !== 1) throw new Error(`les 25 communes n’ont pas un seul EPCI : ${[...epci].join(', ')}`);

// Projection : équirectangulaire corrigée de cos(latitude) — sur 40 km, l’écart
// avec Lambert 93 est invisible, et elle n’a besoin d’aucune bibliothèque.
const anneaux = (g) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);
let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
for (const f of choisies) for (const p of anneaux(f.geometry)) for (const [lo, la] of p[0]) {
  x0 = Math.min(x0, lo); x1 = Math.max(x1, lo); y0 = Math.min(y0, la); y1 = Math.max(y1, la);
}
const k = Math.cos(((y0 + y1) / 2) * Math.PI / 180);
const L = 1000;                                    // largeur du repère
const ech = L / ((x1 - x0) * k);
const H = Math.round((y1 - y0) * ech);
const proj = ([lo, la]) => [(lo - x0) * k * ech, (y1 - la) * ech];

const communes = choisies.map((f) => {
  let d = ''; let sx = 0; let sy = 0; let n = 0;
  for (const poly of anneaux(f.geometry)) for (const anneau of poly) {
    // simplification : on ne garde un point que s’il est à plus de 1,5 unité du
    // précédent (1 unité ≈ 1 px à l’écran) — invisible, et 10 fois moins lourd
    const pts = [];
    for (const c of anneau) {
      const [x, y] = proj(c);
      const der = pts[pts.length - 1];
      if (!der || Math.hypot(x - der[0], y - der[1]) > 1.5) pts.push([x, y]);
    }
    d += 'M' + pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L') + 'Z';
    for (const [x, y] of pts) { sx += x; sy += y; n++; }
  }
  return { nom: f.properties.nom, code: f.properties.code, cx: +(sx / n).toFixed(1), cy: +(sy / n).toFixed(1), d };
});
const sortie = { apercu: manquantes.length > 0, manquantes, source: 'Loiret : geo.api.gouv.fr ; Loir-et-Cher : github.com/gregoiredavid/france-geojson — d’après IGN ADMIN EXPRESS, licence ouverte Etalab', epci: [...epci][0], largeur: L, hauteur: H, communes };
writeFileSync(join(ici, 'donnees', 'communes-cctvl.json'), JSON.stringify(sortie));

const page = join(ici, 'assemblage.html');
const html = readFileSync(page, 'utf8');
const motif = /const DONNEES = \/\*COMMUNES\*\/[\s\S]*?\/\*FIN\*\//;
if (!motif.test(html)) throw new Error('marqueurs /*COMMUNES*/ … /*FIN*/ introuvables dans assemblage.html');
writeFileSync(page, html.replace(motif, () => `const DONNEES = /*COMMUNES*/${JSON.stringify(sortie)}/*FIN*/`));
console.log(`${communes.length} communes, EPCI ${sortie.epci}, repère ${L} × ${H}, ${(JSON.stringify(sortie).length / 1024).toFixed(0)} Ko intégrés`);
