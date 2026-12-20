// La CI n’est pas un habitant (leçon MAT, ADR-0048) : toute requête qui ne vise
// pas le serveur de test est coupée. Source unique pour toutes les specs E2E.
//
// Et chaque page ouverte par une spec est surveillée : une violation de la
// politique de contenu (CSP, décision 0078) — un script, une image, un worker
// que la politique refuse — fait échouer le fichier. Sans ce relevé, une CSP
// trop stricte casserait un écran en silence : le navigateur bloque, la page
// reste d’apparence normale, et seul un test qui regarde l’effet précis le voit.
import { after } from 'node:test';

export const violationsCsp = [];

// Pas d’exception ici : un `after` qui lève empêche ceux de la spec de tourner
// (navigateur et serveur restent ouverts, le fichier ne rend plus la main).
after(() => {
  if (!violationsCsp.length) return;
  console.error(`not ok — ${violationsCsp.length} violation(s) de la politique de contenu (CSP, décision 0078) :`);
  for (const v of violationsCsp) console.error(`  ${v.directive} ← ${v.bloque} (${v.page}${v.source ? `, ${v.source}:${v.ligne}` : ''})`);
  process.exitCode = 1;
});

export async function couperReseauExterne(contexte) {
  await contexte.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url());
    return hostname === 'localhost' || hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  await contexte.exposeBinding('__violationCsp', ({ page }, v) => { violationsCsp.push({ page: page.url(), ...v }); });
  await contexte.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__violationCsp({ directive: e.effectiveDirective, bloque: e.blockedURI, source: e.sourceFile, ligne: e.lineNumber });
    });
  });
}
