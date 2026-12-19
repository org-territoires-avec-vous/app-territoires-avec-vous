// Relecture rapide, sans encoder : une image PNG par instant demandé.
//   node film/planche.js 12 33.5 58      → film/sortie/planche/t12.png, …
//   node film/planche.js --page=assemblage 3 9   (le film court vertical)
// Utile pour vérifier une scène après une retouche, en quelques secondes au
// lieu des minutes d’un rendu complet.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ici = dirname(fileURLToPath(import.meta.url));
const dir = join(ici, 'sortie', 'planche');
mkdirSync(dir, { recursive: true });
const optPage = process.argv.find((a) => a.startsWith('--page='));
const nomPage = optPage ? optPage.slice(7) : 'presentation';
const instants = process.argv.slice(2).filter((a) => !a.startsWith('--')).map(Number);
const b = await chromium.launch();
const taille = nomPage === 'assemblage' ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
const p = await b.newPage({ viewport: taille });
p.on('pageerror', (e) => console.error('erreur JS :', e.message));
await p.goto(new URL(`${nomPage}.html?rendu=1`, `file://${ici}/`).href);
await p.waitForFunction(() => window.filmPret === true);
for (const t of instants) {
  await p.evaluate((x) => window.filmSeek(x), t);
  await p.screenshot({ path: join(dir, `${nomPage}-t${t}.png`) });
}
console.log(`${instants.length} image(s) dans ${dir} — durée du film : ${await p.evaluate(() => window.filmDuree)} s`);
await b.close();
