// Lance chaque fichier de test dans son propre processus (`node fichier`),
// pas via `node --test` : sur Node 22.23.x, l’IPC du lanceur plante au hasard
// en CI (« Unable to deserialize cloned data »), leçon reprise de MAT.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';

const racines = process.argv.slice(2);
if (racines.length === 0) racines.push('tests');

function lister(dossier) {
  return readdirSync(dossier).flatMap((nom) => {
    const chemin = join(dossier, nom);
    if (statSync(chemin).isDirectory()) return nom === 'fixtures' ? [] : lister(chemin);
    return nom.endsWith('.test.js') ? [chemin] : [];
  });
}

const fichiers = racines.flatMap(lister).sort();
if (fichiers.length === 0) {
  console.error('Aucun fichier *.test.js trouvé : un lanceur qui ne lance rien ne doit pas verdir.');
  process.exit(1);
}

let echecs = 0;
for (const fichier of fichiers) {
  console.log(`\n▶ ${relative(process.cwd(), fichier)}`);
  const r = spawnSync(process.execPath, [fichier], { stdio: 'inherit' });
  if (r.status !== 0) echecs++;
}
console.log(`\n${fichiers.length - echecs}/${fichiers.length} fichiers de test réussis.`);
process.exit(echecs ? 1 : 0);
