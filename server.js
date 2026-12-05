// Écoute seulement. Toute route se monte dans app.js.
import { construireApp } from './app.js';
import { creerPool } from './db/contexte.js';
import { creerEnvoyeurPush } from './lib/push.js';
import { demarrerTaches } from './lib/taches.js';

const port = Number(process.env.PORT) || 3000;
const pool = creerPool();
// Tâches planifiées (publications programmées, agendas iCal) : sûres à plusieurs instances.
demarrerTaches(pool, { envoyerPush: creerEnvoyeurPush() });
construireApp({ pool }).listen(port, () => {
  console.log(`Territoires Avec Vous à l’écoute sur le port ${port}`);
});
