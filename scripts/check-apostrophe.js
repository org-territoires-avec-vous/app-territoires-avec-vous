// Contrôle d’apostrophe (CLAUDE.md règle 7) : un libellé affiché à l’habitant
// utilise l’apostrophe typographique ’ (U+2019), jamais l’apostrophe droite '.
//
// Périmètre (les libellés, pas le code) :
//   • i18n/**/*.json      → toutes les valeurs de type chaîne (pas les clés) ;
//   • gabarits/**/*.html  → le texte entre les balises et les attributs lus par
//                            l’habitant ou sa synthèse vocale (alt, title, aria-*,
//                            placeholder, content, label). Scripts, styles et
//                            commentaires sont ignorés, de même que les guillemets
//                            simples qui délimitent un attribut.
// Les formes encodées (&#39; &#x27; &apos;) sont refusées aussi.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const INTERDITS = /'|&#0*39;|&#x0*27;|&apos;/gi;
const ATTRIBUTS_LUS = /^(alt|title|placeholder|content|label|aria-[a-z-]+)$/i;

function ligneDe(texte, index) {
  return texte.slice(0, index).split('\n').length;
}

function fautes(segment, origine, decalage, contexte) {
  const sortie = [];
  for (const m of segment.matchAll(INTERDITS)) {
    sortie.push({ ligne: ligneDe(origine, decalage + m.index), contexte });
  }
  return sortie;
}

// Remplace une zone par des espaces en gardant les sauts de ligne (numéros de ligne exacts).
function blanchir(texte, motif) {
  return texte.replace(motif, (z) => z.replace(/[^\n]/g, ' '));
}

export function verifierHtml(html) {
  let t = blanchir(html, /<!--[\s\S]*?-->/g);
  t = blanchir(t, /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi);
  const resultat = [];
  const balise = /<[^>]*>/g;
  let fin = 0;
  for (const m of t.matchAll(balise)) {
    resultat.push(...fautes(t.slice(fin, m.index), html, fin, 'texte'));
    const attr = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    for (const a of m[0].matchAll(attr)) {
      if (!ATTRIBUTS_LUS.test(a[1])) continue;
      const valeur = a[2] ?? a[3] ?? a[4] ?? '';
      const debutValeur = m.index + a.index + a[0].length - valeur.length - (a[4] === undefined ? 1 : 0);
      resultat.push(...fautes(valeur, html, debutValeur, `attribut ${a[1]}`));
    }
    fin = m.index + m[0].length;
  }
  resultat.push(...fautes(t.slice(fin), html, fin, 'texte'));
  return resultat;
}

export function verifierJson(source) {
  const donnees = JSON.parse(source);
  const resultat = [];
  (function parcourir(v, chemin) {
    if (typeof v === 'string') {
      if (v.match(INTERDITS)) resultat.push({ ligne: null, contexte: chemin || '(racine)' });
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => parcourir(x, `${chemin}[${i}]`));
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) parcourir(x, chemin ? `${chemin}.${k}` : k);
    }
  })(donnees, '');
  return resultat;
}

function lister(dossier, extension) {
  if (!existsSync(dossier)) return [];
  return readdirSync(dossier).flatMap((nom) => {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return lister(chemin, extension);
    return nom.endsWith(extension) ? [chemin] : [];
  });
}

export function verifierDepot(racine) {
  const fichiers = [
    ...lister(join(racine, 'i18n'), '.json').map((f) => [f, verifierJson]),
    ...lister(join(racine, 'gabarits'), '.html').map((f) => [f, verifierHtml]),
  ];
  const erreurs = [];
  for (const [f, verifier] of fichiers) {
    for (const e of verifier(readFileSync(f, 'utf8'))) erreurs.push({ fichier: relative(racine, f), ...e });
  }
  return { fichiers: fichiers.length, erreurs };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const racine = process.argv[2] || process.cwd();
  const { fichiers, erreurs } = verifierDepot(racine);
  for (const e of erreurs) {
    console.error(`${e.fichier}${e.ligne ? `:${e.ligne}` : ''} — apostrophe droite dans ${e.contexte} : utiliser ’ (U+2019)`);
  }
  if (erreurs.length) process.exit(1);
  console.log(`Apostrophes : ${fichiers} fichier(s) de libellés contrôlé(s), aucune apostrophe droite.`);
}
