// Intègre Nunito (police de l’application, public/polices/) en base64 dans
// presentation.html, entre les balises <style id="polices">…</style>.
// Pourquoi en base64 : le film doit être une page autonome, sans aucune requête,
// et Chromium refuse une police chargée en file:// depuis une page en file://
// (origine opaque) — le film partirait en police système, sans erreur.
// Idempotent : relancer remplace le bloc, il ne l’ajoute pas une seconde fois.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ici = dirname(fileURLToPath(import.meta.url));
const page = join(ici, 'presentation.html');
const police = readFileSync(join(ici, '..', 'public', 'polices', 'nunito-variable-latin.woff2')).toString('base64');
const bloc = `<style id="polices">@font-face{font-family:Nunito;font-style:normal;font-weight:200 1000;font-display:block;src:url(data:font/woff2;base64,${police}) format('woff2')}</style>`;
const avant = readFileSync(page, 'utf8');
const motif = /<style id="polices">[^<]*<\/style>/;
if (!motif.test(avant)) throw new Error('bloc <style id="polices"> introuvable');
const apres = avant.replace(motif, () => bloc);
writeFileSync(page, apres);
console.log(`police intégrée : ${(police.length / 1024).toFixed(0)} Ko de base64 ; page ${(avant.length / 1024).toFixed(0)} → ${(apres.length / 1024).toFixed(0)} Ko`);
