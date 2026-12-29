// Écoute seulement. Toute route se monte dans app.js.
import { construireApp } from './app.js';
import { creerArret } from './lib/arret.js';
import { creerPool } from './db/contexte.js';
import { creerEnvoyeurPush } from './lib/push.js';
import { demarrerTaches } from './lib/taches.js';
import { creerEnvoyeur } from './lib/mail.js';
import { creerSourcesEnvironnement } from './lib/environnement.js';
import { configS3, creerStockage } from './lib/s3.js';

const port = Number(process.env.PORT) || 3000;
const pool = creerPool();
// Tâches planifiées (publications programmées, agendas iCal, MEL) : sûres à plusieurs instances.
// Le stockage sert aux purges RGPD (photos des signalements effacés).
// Une seule instance des sources : les alertes météo et les écrans partagent la lecture du flux.
const sourcesEnvironnement = creerSourcesEnvironnement();
const arreterTaches = demarrerTaches(pool, { sourcesEnvironnement, envoyerPush: creerEnvoyeurPush(), envoyerMail: creerEnvoyeur(), stockage: configS3() && creerStockage(configS3()) });
const serveur = construireApp({ pool, sourcesEnvironnement }).listen(port, () => {
  console.log(`Territoire Avec Vous à l’écoute sur le port ${port}`);
});

// Arrêt demandé par l’hébergeur (déploiement, redémarrage) : décision 0094.
const arreter = creerArret({ serveur, pool, arreterTaches });
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => arreter(signal).then(() => process.exit(0)));
