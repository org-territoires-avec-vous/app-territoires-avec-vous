// Pose une musique EN BOUCLE sur le film et écrit une seconde version, sonore.
//
//   node film/ajouter-musique.js film/musique/<piste>.mp3 [--format=16x9] [--fondu=2.5]
//                                [--fin=116] [--reprise=4]
//
// --fin : où couper la piste avant de boucler (s). Une piste a souvent sa propre
//   fin, un fondu puis du silence : bouclée telle quelle, on entend un creux.
// --reprise : où reprend la copie suivante (s), pour sauter l’intro progressive.
//
// Sortie : film/sortie/tav-presentation-16x9-musique.mp4
//
// ⛔ LE FILM MUET RESTE LA RÉFÉRENCE ; cette version s’ajoute à côté. Tout ce qui
// compte est écrit à l’écran : une salle sans enceintes ou un réseau qui lit en
// sourdine ne perdent rien.
// ⛔ Aucune piste sans licence écrite (film/musique/SOURCE.md). Un titre du
// commerce enregistré depuis une application de streaming n’en a pas : l’abonnement
// permet d’écouter, pas de synchroniser une musique sur une vidéo diffusée.
//
// Choix techniques :
// • L’image n’est PAS réencodée (-c:v copy) : recompresser un H.264 pour lui coller
//   du son, c’est une perte de qualité et des minutes de calcul pour rien.
// • La boucle se fait par FONDU ENCHAÎNÉ (acrossfade, courbes qsin à puissance
//   constante : des courbes linéaires creusent le raccord de ~3 dB, mesuré) entre deux copies de la piste,
//   pas par -stream_loop : celui-ci recolle la fin au début sans transition, et le
//   raccord s’entend comme un saut, à chaque tour.
// • loudnorm AVANT les fondus d’entrée et de sortie : normalisant par fenêtres, il
//   remonterait sinon le volume pendant le fondu final, qui ne finirait jamais.
// • -map 1:a:0 : un MP3 étiqueté porte souvent sa pochette comme flux VIDÉO ;
//   sans sélection explicite, ffmpeg pourrait l’embarquer comme seconde image.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const ici = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => {
  const [k, v] = a.slice(2).split('='); return [k, v ?? true];
}));
const piste = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!piste || !existsSync(piste)) {
  console.error('Usage : node film/ajouter-musique.js <piste audio> [--format=16x9] [--fondu=2.5] [--entree=1.5] [--sortie=3] [--debut=0]');
  process.exit(1);
}
const nomPage = args.page || 'presentation';
const format = args.format || (nomPage === 'assemblage' ? '9x16' : '16x9');
const FONDU = +(args.fondu || 2.5);        // s — raccord de boucle
// Fondus d’entrée et de sortie. Une piste composée à la durée du film (assemblage)
// a déjà son attaque et sa chute : un fondu de 1,5 s en entrée en mangerait le premier
// accord, d’où --entree=0.05 --sortie=0.3 pour elle.
const ENTREE = +(args.entree ?? 1.5);
const SORTIE = +(args.sortie ?? 3);
const REPRISE = +(args.reprise || 0);
// --debut : le film commence à cet instant de la piste (caler un temps fort sur une
// scène, sans toucher au film)
const DEBUT = +(args.debut || 0);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = FFMPEG.replace(/ffmpeg$/, 'ffprobe');
const VAR = args.variante ? '-' + args.variante : '';
const film = join(ici, 'sortie', `tav-${nomPage}-${format}${VAR}.mp4`);
const sortie = join(ici, 'sortie', `tav-${nomPage}-${format}${VAR}-musique.mp4`);
if (!existsSync(film)) {
  console.error(`✗ ${film} absent : lancer d’abord node film/rendre-video.js`);
  process.exit(1);
}

const duree = (f) => +spawnSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }).stdout.trim();
const dFilm = duree(film);
const dBrute = duree(piste);
const FIN = Math.min(+(args.fin || dBrute), dBrute);
const dPiste = FIN - DEBUT;                 // durée utile de la 1re copie
if (!(dPiste > FONDU * 2)) { console.error(`✗ piste trop courte (${dPiste} s) pour un raccord de ${FONDU} s`); process.exit(1); }

// Combien de copies pour couvrir le film, chaque raccord mangeant FONDU secondes.
// La 1re copie va de 0 à FIN ; les suivantes de REPRISE à FIN.
const dSuite = FIN - REPRISE;
if (!(dSuite > FONDU * 2)) { console.error('✗ --reprise trop proche de --fin'); process.exit(1); }
const copies = dPiste >= dFilm ? 1 : 1 + Math.ceil((dFilm - dPiste) / (dSuite - FONDU));
const entrees = [];
for (let i = 0; i < copies; i++) {
  const de = i > 0 ? REPRISE : DEBUT;
  if (de > 0) entrees.push('-ss', String(de));
  entrees.push('-t', String(i > 0 ? dSuite : dPiste), '-i', resolve(piste));
}
let chaine = '';
let prec = '[1:a:0]';
for (let i = 1; i < copies; i++) {
  const lbl = `[b${i}]`;
  chaine += `${prec}[${i + 1}:a:0]acrossfade=d=${FONDU}:c1=qsin:c2=qsin${lbl};`;
  prec = lbl;
}
const finFondu = Math.max(0, dFilm - SORTIE);
chaine += `${prec}atrim=0:${dFilm},asetpts=N/SR/TB,loudnorm=I=-16:TP=-1.5:LRA=11,afade=t=in:d=${ENTREE},afade=t=out:st=${finFondu}:d=${SORTIE},aresample=48000[son]`;

const r = spawnSync(FFMPEG, ['-y', '-loglevel', 'error', '-i', film, ...entrees,
  '-filter_complex', chaine, '-map', '0:v:0', '-map', '[son]',
  '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-movflags', '+faststart', '-shortest', sortie],
{ stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status || 1);
const mo = statSync(sortie).size / 1024 / 1024;
console.log(`${sortie}\n  piste ${DEBUT}–${FIN} s puis ${REPRISE}–${FIN} s × ${copies - 1} (raccords en fondu de ${FONDU} s) · film ${dFilm.toFixed(1)} s · ${mo.toFixed(1)} Mo`);
