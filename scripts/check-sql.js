// Contrôle statique (T04) : aucune requête SQL hors de withContext.
//
// Seuls db/contexte.js (withContext) et db/migrate.js (lanceur, rôle propriétaire)
// importent `pg` ou ouvrent une connexion. Ailleurs, l’accès à la base passe par
// withContext(pool, ctx, (q) => q.query(…)) : le pool est opaque hors de
// db/contexte.js, et seul le paramètre `q` (convention) peut appeler .query(.
// Les tests (tests/) sont hors périmètre : ils mesurent la base, ils ne la servent pas.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const AUTORISES = new Set(['db/contexte.js', 'db/migrate.js', 'db/preparer.js']);
// `vendor` : bibliothèques tierces servies au navigateur telles quelles (Leaflet, MapLibre) —
// elles ne parlent jamais à la base, et leur `.query(` n’est pas du SQL.
const IGNORES = new Set(['node_modules', '.git', 'tests', 'docs', 'scripts', 'vendor']);

const MOTIFS = [
  { re: /\bfrom\s+['"]pg['"]|\bimport\s*\(\s*['"]pg['"]\s*\)|\brequire\s*\(\s*['"]pg['"]\s*\)/, quoi: 'import de pg' },
  { re: /(?:^|[^\w$])(?!q\.query)[\w$\])]+\.query\s*\(/, quoi: 'appel .query( ailleurs que sur q' },
  { re: /\benvelopperPool\b/, quoi: 'pool construit à la main' },
  { re: /\.connect\s*\(/, quoi: 'appel .connect(' },
];

export function fautesSql(source) {
  const fautes = [];
  source.split('\n').forEach((ligne, i) => {
    const code = ligne.replace(/\/\/.*$/, '');
    for (const m of MOTIFS) if (m.re.test(code)) fautes.push({ ligne: i + 1, quoi: m.quoi });
  });
  return fautes;
}

function fichiers(racine, dossier = racine) {
  return readdirSync(dossier).flatMap((nom) => {
    if (IGNORES.has(nom)) return [];
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return fichiers(racine, chemin);
    return /\.(js|mjs|cjs)$/.test(nom) ? [chemin] : [];
  });
}

export function verifier(racine) {
  const erreurs = [];
  for (const f of fichiers(racine)) {
    const rel = relative(racine, f).split(sep).join('/');
    if (AUTORISES.has(rel)) continue;
    for (const e of fautesSql(readFileSync(f, 'utf8'))) erreurs.push(`${rel}:${e.ligne} : ${e.quoi} hors de withContext`);
  }
  return erreurs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const racine = join(fileURLToPath(new URL('.', import.meta.url)), '..');
  const erreurs = verifier(racine);
  if (erreurs.length) {
    console.error('Requêtes SQL hors de withContext :\n  ' + erreurs.join('\n  '));
    process.exit(1);
  }
  console.log('SQL : aucune requête hors de withContext.');
}
