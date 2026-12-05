// La CI n’est pas un habitant (leçon MAT, ADR-0048) : toute requête qui ne vise
// pas le serveur de test est coupée. Source unique pour toutes les specs E2E.
export async function couperReseauExterne(contexte) {
  await contexte.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url());
    return hostname === 'localhost' || hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
}
