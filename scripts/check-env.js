// Contrôle de .env.example (T01) :
//   1. il liste toutes les variables du tableau de docs/architecture.md §4 ;
//   2. il liste toutes les variables lues par le code (lecture de process.env) ;
//   3. il ne contient aucune valeur secrète : une variable dont le nom désigne un
//      secret est vide, et aucune URL ne porte d’identifiants (user:motdepasse@).
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const NOM_SECRET = /(SECRET|PRIVATE|PASSWORD|PASSWD|TOKEN|_KEY)$|_(SECRET|PRIVATE|PASSWORD|TOKEN)_/;
const URL_AVEC_IDENTIFIANTS = /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]*:[^/@\s]*@/i;
const IGNORES = new Set(['node_modules', '.git', 'tests', 'docs']);

export function lireEnvExample(source) {
  const variables = new Map();
  source.split('\n').forEach((ligne, i) => {
    const l = ligne.trim();
    if (!l || l.startsWith('#')) return;
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(l);
    if (!m) throw new Error(`.env.example ligne ${i + 1} illisible : ${ligne}`);
    variables.set(m[1], { valeur: m[2].trim(), ligne: i + 1 });
  });
  return variables;
}

export function valeursSecretes(variables) {
  const erreurs = [];
  for (const [nom, { valeur, ligne }] of variables) {
    if (NOM_SECRET.test(nom) && valeur !== '') erreurs.push(`ligne ${ligne} : ${nom} doit rester vide (secret)`);
    if (URL_AVEC_IDENTIFIANTS.test(valeur)) erreurs.push(`ligne ${ligne} : ${nom} porte des identifiants dans son URL`);
  }
  return erreurs;
}

export function variablesDocumentees(architecture) {
  const section = architecture.split(/^## /m).find((s) => s.startsWith('4.')) ?? '';
  const noms = new Set();
  for (const ligne of section.split('\n')) {
    if (!ligne.startsWith('|')) continue;
    const premiere = ligne.split('|')[1] ?? '';
    for (const m of premiere.matchAll(/`([A-Z][A-Z0-9_]*)`/g)) noms.add(m[1]);
  }
  return noms;
}

function fichiersJs(dossier) {
  return readdirSync(dossier).flatMap((nom) => {
    if (IGNORES.has(nom)) return [];
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return fichiersJs(chemin);
    return /\.(js|mjs|cjs)$/.test(nom) ? [chemin] : [];
  });
}

export function variablesDuCode(racine) {
  const noms = new Map();
  for (const f of fichiersJs(racine)) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/process\.env(?:\.([A-Z][A-Z0-9_]*)|\[\s*['"]([A-Z][A-Z0-9_]*)['"]\s*\])/g)) {
      noms.set(m[1] ?? m[2], relative(racine, f));
    }
  }
  return noms;
}

export function verifier(racine) {
  const chemin = join(racine, '.env.example');
  if (!existsSync(chemin)) return ['.env.example absent'];
  const variables = lireEnvExample(readFileSync(chemin, 'utf8'));
  const erreurs = valeursSecretes(variables);
  const archi = join(racine, 'docs', 'architecture.md');
  if (existsSync(archi)) {
    const documentees = variablesDocumentees(readFileSync(archi, 'utf8'));
    if (documentees.size === 0) erreurs.push('aucune variable lue dans docs/architecture.md §4 : le contrôle ne mesurerait rien');
    for (const nom of documentees) if (!variables.has(nom)) erreurs.push(`${nom} (docs/architecture.md §4) absente de .env.example`);
  }
  for (const [nom, fichier] of variablesDuCode(racine)) {
    if (!variables.has(nom)) erreurs.push(`${nom} (lue dans ${fichier}) absente de .env.example`);
  }
  return erreurs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const erreurs = verifier(process.argv[2] || process.cwd());
  for (const e of erreurs) console.error(`.env.example — ${e}`);
  if (erreurs.length) process.exit(1);
  console.log('.env.example : complet, aucune valeur secrète.');
}
