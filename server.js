// Écoute seulement. Toute route se monte dans app.js.
import { construireApp } from './app.js';
import { creerPool } from './db/contexte.js';
import { creerEnvoyeurPush } from './lib/push.js';
import { demarrerTaches } from './lib/taches.js';
import { creerEnvoyeur } from './lib/mail.js';
import { configS3, creerStockage } from './lib/s3.js';

const port = Number(process.env.PORT) || 3000;
const pool = creerPool();
// Tâches planifiées (publications programmées, agendas iCal, MEL) : sûres à plusieurs instances.
// Le stockage sert aux purges RGPD (photos des signalements effacés).
demarrerTaches(pool, { envoyerPush: creerEnvoyeurPush(), envoyerMail: creerEnvoyeur(), stockage: configS3() && creerStockage(configS3()) });
construireApp({ pool }).listen(port, () => {
  console.log(`Territoire Avec Vous à l’écoute sur le port ${port}`);
});
