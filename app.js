// Construit l’application Express, sans écouter : testable (pattern MAT, ADR-0006 backend).
import express from 'express';

export function construireApp() {
  const app = express();
  app.disable('x-powered-by');

  // Sonde de santé : ne touche à aucune donnée communale.
  app.get('/sante', (_req, res) => {
    res.json({ ok: true });
  });

  return app;
}
