// Coquille de la PWA (T05) : enregistre le service worker de CETTE adresse.
// La portée est le répertoire de la page (« ./ ») : deux communes sur une même
// adresse partagée (/commune-a/, /commune-b/) ont deux service workers, donc
// deux applications installables et deux abonnements push distincts.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
}
