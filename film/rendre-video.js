// Rendu du film : presentation.html → MP4 H.264, image par image.
//
//   node film/rendre-video.js                      # 16:9, 30 i/s, film complet
//   node film/rendre-video.js --de=40 --a=58       # un extrait (relecture rapide)
//   node film/rendre-video.js --fps=25 --crf=22    # réglages ponctuels
//   node film/rendre-video.js --page=assemblage    # le film court vertical
//
// Principe : Playwright ouvre la page, appelle filmSeek(i/FPS), photographie, et
// pousse l’image dans ffmpeg par un TUYAU (-f image2pipe). Jamais sur le disque :
// 120 s × 30 i/s en PNG, c’est plus de 2 Go de fichiers temporaires pour un MP4 de
// quelques mégaoctets.
//
// ffmpeg : il faut un ffmpeg compilé avec libx264 (FFMPEG_PATH=… sinon `ffmpeg` du
// PATH). Celui livré avec Playwright ne fait que du VP8/WebM, qui ne s’ouvre ni sur
// un iPhone ni dans un message.
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { statSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ici = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v ?? true];
}));

// Un format = une géométrie (dans la page, table GEO) + un réglage de diffusion.
// Le crf se règle PAR FORMAT : le poids est une contrainte de diffusion. Le 16:9
// se projette (aucun plafond d’envoi, vu en grand) → crf bas. Un format destiné
// aux messages (WhatsApp refuse au-delà d’environ 16 Mo) prendrait un crf plus
// élevé et un plafond.
// Un film = une page ; chaque page a ses formats (le premier est celui par défaut).
// Le vertical part par message et sur les réseaux : crf plus élevé et plafond de
// 16 Mo (au-delà, WhatsApp refuse l’envoi).
const PAGES = {
  presentation: { '16x9': { w: 1920, h: 1080, crf: 18, plafondMo: null, fichier: 'tav-presentation-16x9' } },
  assemblage: {
    '9x16': { w: 1080, h: 1920, crf: 22, plafondMo: 16, fichier: 'tav-assemblage-9x16' },
    // ordinateur et projection : pas de plafond d’envoi, crf plus bas
    '16x9': { w: 1920, h: 1080, crf: 20, plafondMo: null, fichier: 'tav-assemblage-16x9' },
    // 4:5 : fil Instagram / Facebook / LinkedIn ; même plafond que le 9:16 (partage mobile)
    '4x5': { w: 1080, h: 1350, crf: 22, plafondMo: 16, fichier: 'tav-assemblage-4x5' },
  },
};
const nomPage = args.page || 'presentation';
const FORMATS = PAGES[nomPage];
if (!FORMATS) throw new Error(`page inconnue : ${nomPage} (connues : ${Object.keys(PAGES).join(', ')})`);
const format = args.format || Object.keys(FORMATS)[0];
const F = FORMATS[format];
if (!F) throw new Error(`format inconnu pour ${nomPage} : ${format} (connus : ${Object.keys(FORMATS).join(', ')})`);
const FPS = +(args.fps || 30);
const CRF = +(args.crf || F.crf);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const sortieDir = join(ici, 'sortie');
mkdirSync(sortieDir, { recursive: true });

// 0. ffmpeg sait-il faire du H.264 ? Mieux vaut le savoir avant 6 minutes de capture.
const enc = spawnSync(FFMPEG, ['-hide_banner', '-encoders'], { encoding: 'utf8' });
if (enc.status !== 0 || !/libx264/.test(enc.stdout)) {
  console.error(`✗ ${FFMPEG} absent ou sans libx264. Installer ffmpeg (apt-get install ffmpeg) ou FFMPEG_PATH=…`);
  process.exit(1);
}

const navigateur = await chromium.launch();
// reducedMotion: 'reduce' EXPRÈS : le film ne doit rien devoir aux animations du
// navigateur. S’il bouge sous cette préférence, il bouge partout.
const page = await navigateur.newPage({ viewport: { width: F.w, height: F.h }, deviceScaleFactor: 1, reducedMotion: 'reduce' });

// Aucune requête réseau : tout ce qui n’est pas la page elle-même est refusé et compté.
const url = pathToFileURL(join(ici, nomPage + '.html')).href;
const refusees = [];
await page.route('**/*', (r) => {
  if (r.request().url().split('?')[0] === url) return r.continue();
  if (r.request().url().startsWith('data:')) return r.continue();
  refusees.push(r.request().url());
  return r.abort();
});
const erreurs = [];
page.on('pageerror', (e) => erreurs.push(e.message));

// --variante=cinema+impact : un essai de mise en scène (voir film/README.md)
const VARIANTE = args.variante || '';
await page.goto(`${url}?format=${format}&rendu=1&variante=${encodeURIComponent(VARIANTE)}`);
await page.waitForFunction(() => window.filmPret === true, null, { timeout: 30000 });

// 1. Garde-fous : un film qui ne bouge pas ne se voit qu’à la relecture du MP4.
const controle = await page.evaluate(() => {
  const css = [...document.styleSheets].flatMap((s) => [...s.cssRules].map((r) => r.cssText)).join('\n');
  return {
    duree: window.filmDuree,
    animations: document.getAnimations().length,
    keyframes: /@keyframes/.test(css),
    // la seule « transition » admise est le garde-fou qui les annule toutes
    transitions: css.split('\n').filter((l) => /transition\s*:/.test(l) && !/transition:\s*none/.test(l)).length,
    police: document.fonts.check('900 40px Nunito'),
  };
});
const defauts = [];
if (controle.animations || controle.keyframes) defauts.push('animation CSS présente : elle ne serait pas rendue');
if (controle.transitions) defauts.push('transition CSS présente : elle ne serait pas rendue');
if (!controle.police) defauts.push('police Nunito non chargée : le film partirait en police système');
if (erreurs.length) defauts.push('erreur JS : ' + erreurs.join(' | '));
if (refusees.length) defauts.push('requêtes réseau : ' + refusees.join(', '));
// deux instants différents doivent donner deux images différentes
const empreinte = async (t) => {
  await page.evaluate((x) => window.filmSeek(x), t);
  return createHash('md5').update(await page.screenshot({ type: 'png' })).digest('hex');
};
if ((await empreinte(1)) === (await empreinte(1.5))) defauts.push('filmSeek(1) et filmSeek(1.5) donnent la même image : la page est figée');
if (defauts.length) {
  console.error('✗ rendu refusé :\n  - ' + defauts.join('\n  - '));
  await navigateur.close();
  process.exit(1);
}

const de = +(args.de || 0);
const a = Math.min(+(args.a || controle.duree), controle.duree);
const extrait = de > 0 || a < controle.duree;
const nom = F.fichier + (VARIANTE ? `-${VARIANTE}` : '') + (extrait ? `-extrait-${de}-${a}` : '');
const mp4 = join(sortieDir, nom + '.mp4');
const total = Math.round((a - de) * FPS);
console.log(`Film : ${controle.duree} s · format ${format} ${F.w}×${F.h} · ${FPS} i/s · crf ${CRF} · ${total} images → ${mp4}`);

// 2. ffmpeg lit des PNG sur son entrée standard. yuv420p : sans lui, le fichier ne
// s’ouvre pas sur la moitié des téléphones et QuickTime affiche un écran noir.
// +faststart : l’index en tête, la lecture démarre avant la fin du téléchargement.
const ff = spawn(FFMPEG, ['-y', '-loglevel', 'error',
  '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', String(CRF), '-pix_fmt', 'yuv420p',
  '-profile:v', 'high', '-level', '4.1', '-movflags', '+faststart', '-an', mp4],
{ stdio: ['pipe', 'inherit', 'inherit'] });
const fini = new Promise((ok, ko) => ff.on('close', (c) => (c === 0 ? ok() : ko(new Error('ffmpeg a échoué : code ' + c)))));
ff.stdin.on('error', () => {}); // l’échec se lit dans le code de sortie

const debut = Date.now();
for (let i = 0; i < total; i++) {
  await page.evaluate((x) => window.filmSeek(x), de + i / FPS);
  const img = await page.screenshot({ type: 'png' });
  // contre-pression : si ffmpeg n’avale plus, on attend au lieu d’empiler en mémoire
  if (!ff.stdin.write(img)) await new Promise((r) => ff.stdin.once('drain', r));
  if (i % (FPS * 5) === 0) {
    const s = (Date.now() - debut) / 1000;
    process.stdout.write(`\r  ${i}/${total} images · ${s.toFixed(0)} s écoulées · reste ~${((total - i) * s / Math.max(i, 1)).toFixed(0)} s   `);
  }
}
ff.stdin.end();
await fini;
console.log(`\r  ${total}/${total} images · ${((Date.now() - debut) / 1000).toFixed(0)} s            `);

// 3. L’affiche (vignette du post) : une image du film, en JPEG.
if (!extrait) {
  const tAffiche = args.affiche != null ? +args.affiche : controle.duree - 0.5;
  await page.evaluate((x) => window.filmSeek(x), tAffiche);
  await page.evaluate(() => { document.getElementById('barre').style.display = 'none'; });
  const jpg = join(sortieDir, nom + '-affiche.jpg');
  await page.screenshot({ type: 'jpeg', quality: 90, path: jpg });
  console.log(`Affiche : ${jpg} (t = ${tAffiche} s)`);
}
await navigateur.close();

// 4. Vérifier le POIDS, pas seulement la durée : après chaque rallonge du film.
const sonde = spawnSync((process.env.FFMPEG_PATH || 'ffmpeg').replace(/ffmpeg$/, 'ffprobe'),
  ['-v', 'error', '-show_entries', 'format=duration:stream=codec_name,pix_fmt,profile,width,height', '-of', 'default=nw=1', mp4], { encoding: 'utf8' });
const mo = statSync(mp4).size / 1024 / 1024;
console.log(`MP4 : ${mo.toFixed(1)} Mo\n${(sonde.stdout || '').trim().replace(/\n/g, ' · ')}`);
if (F.plafondMo && mo > F.plafondMo) {
  console.error(`✗ ${mo.toFixed(1)} Mo dépasse le plafond de diffusion (${F.plafondMo} Mo) : monter le crf de ce format.`);
  process.exit(1);
}
