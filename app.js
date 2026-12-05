// Construit l’application Express, sans écouter : testable (pattern MAT, ADR-0006 backend).
//
// Dépendances injectées :
//   • pool : connexions du rôle tav_app (créé à la première requête sinon) ;
//   • authentifier(req) → { utilisateur_id, role, territoire_id, commune_id } | null.
//     Par défaut personne n’est admin ; la session par lien e-mail arrive avec T07.
import express from 'express';
import { creerPool } from './db/contexte.js';
import { identifier } from './lib/acces.js';
import { routesAdmin } from './routes/admin.js';
import { routesCommune } from './routes/commune.js';
import { routeTls } from './routes/tls.js';
import { creerResolveur } from './lib/resolution.js';

export function construireApp({ pool = null, authentifier = async () => null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  let poolCourant = pool;
  const obtenirPool = () => (poolCourant ??= creerPool());
  const resoudre = creerResolveur(obtenirPool);
  app.locals.resoudre = resoudre;

  // Sonde de santé : ne touche à aucune donnée communale.
  app.get('/sante', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/tls/autorise', routeTls(obtenirPool));

  app.use('/api/admin', identifier(authentifier));
  app.use(routesAdmin(obtenirPool));

  // Tout le reste : la commune de l’adresse (coquille, manifest, service worker).
  app.use(routesCommune(obtenirPool, resoudre));

  // Erreur : jamais de détail technique vers le client.
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ erreur: 'erreur interne' });
  });

  return app;
}
