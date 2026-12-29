// Arrêt propre (décision 0094) : l’hébergeur envoie SIGTERM à chaque
// déploiement. On n’accepte plus de requête, on finit celles en cours, puis on
// rend les connexions à la base. Au-delà du délai, on part quand même :
// l’hébergeur tuerait le processus de toute façon.
export function creerArret({ serveur, pool, arreterTaches = () => {}, delaiMs = 8000 }) {
  return async (signal) => {
    console.log(`arrêt demandé (${signal}) : fin des requêtes en cours`);
    arreterTaches();
    let minuterie;
    const limite = new Promise((ok) => { minuterie = setTimeout(() => ok(false), delaiMs); });
    const propre = (async () => {
      await new Promise((ok) => { serveur.close(ok); serveur.closeIdleConnections(); });
      await pool.fermer();
      return true;
    })();
    const fini = await Promise.race([propre, limite]);
    clearTimeout(minuterie);
    if (!fini) serveur.closeAllConnections();
    console.log(fini ? 'arrêt propre' : 'arrêt forcé : délai dépassé');
    return fini;
  };
}
