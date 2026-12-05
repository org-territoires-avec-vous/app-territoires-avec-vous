// Import en ligne de commande : `npm run import:epci -- <SIREN> [--fictif]`.
// Rôle tav_app (DATABASE_URL), contexte super_admin ; source geo.api.gouv.fr.
import { fileURLToPath } from 'node:url';
import { creerPool } from './contexte.js';
import { recupererEpci } from '../lib/geo.js';
import { importerEpci } from '../lib/referentiel.js';

async function principal([siren, ...options]) {
  const pool = creerPool();
  try {
    const bilan = await importerEpci(pool, await recupererEpci(siren), { fictif: options.includes('--fictif') });
    console.log(JSON.stringify(bilan, null, 2));
    if (bilan.conflits.length) process.exitCode = 2;
  } finally {
    await pool.fermer();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
