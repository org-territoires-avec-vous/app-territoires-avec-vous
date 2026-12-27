// Service worker d’une commune (T05, T13). Sa portée est l’adresse de la
// commune : il ne voit que ses propres pages et ne reçoit que ses notifications.
// Le précache des fichiers hachés arrive avec le build (décision 0005).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Ouverture instantanée (décision 0079) : la page d’accueil de la commune est
// gardée sur le téléphone. Réseau d’abord, mais s’il ne répond pas en
// DELAI_ACCUEIL ms (serveur en veille, réseau lent), la copie gardée s’affiche
// aussitôt — l’écran d’ouverture bleu au lieu d’un écran blanc — et la réponse
// du réseau, quand elle arrive, remplace la copie pour la prochaine ouverture.
// Seule l’accueil (adresse exacte de la portée, sans paramètre) est concerné :
// ni consoles, ni API, ni pages d’information.
const CACHE_ACCUEIL = 'tav-accueil-v1';
const DELAI_ACCUEIL = 1200;
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET' || r.mode !== 'navigate' || r.url !== self.registration.scope) return;
  const reseau = fetch(r).then(async (rep) => {
    if (rep.ok && rep.type === 'basic') {
      const c = await caches.open(CACHE_ACCUEIL);
      await c.put(self.registration.scope, rep.clone());
    }
    return rep;
  });
  e.waitUntil(reseau.catch(() => {}));
  e.respondWith((async () => {
    const copie = await caches.match(self.registration.scope, { cacheName: CACHE_ACCUEIL });
    if (!copie) return reseau;
    const delai = new Promise((ok) => { setTimeout(() => ok(null), DELAI_ACCUEIL); });
    const premiere = await Promise.race([reseau.catch(() => null), delai]);
    return premiere ?? copie;
  })());
});

// Adresse de la commune qui a publié (une commune suivie n’est pas celle du
// service worker) ; même hôte : même origine, sinon https.
const base = (a) => {
  if (!a || typeof a.hote !== 'string' || typeof a.chemin !== 'string' || !a.chemin.startsWith('/')) return self.registration.scope;
  try { return new URL(a.chemin, a.hote === self.location.hostname ? self.location.origin : `https://${a.hote}`).href; } catch { return self.registration.scope; }
};

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = {}; }
  if (!d.titre) return;
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.titre, {
      body: d.corps ?? '',
      icon: new URL('icone.png', self.registration.scope).href,
      // Barre d’état Android : silhouette aux initiales de la commune (comme le « MAT » de MAT).
      badge: new URL('badge.png', self.registration.scope).href,
      // Alerte météo (décision 0093) : l’écran de la commune de l’abonné ; sinon la publication.
      data: { url: d.ecran === 'meteo' ? new URL('#meteo', self.registration.scope).href : new URL(`#publication-${d.id ?? ''}`, base(d.adresse)).href },
    }),
    // Pastille sur l’icône de l’application installée (comme MAT) ; la page
    // la remet au juste nombre à l’ouverture.
    self.navigator?.setAppBadge?.().catch(() => {}),
  ]));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url ?? self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((fenetres) => {
    const cible = url.split('#')[0];
    const ouverte = fenetres.find((f) => f.url.startsWith(cible));
    return ouverte ? ouverte.navigate(url).then((f) => f?.focus()) : self.clients.openWindow(url);
  }));
});
