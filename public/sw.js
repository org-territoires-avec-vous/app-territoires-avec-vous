// Service worker d’une commune (T05, T13). Sa portée est l’adresse de la
// commune : il ne voit que ses propres pages et ne reçoit que ses notifications.
// Le précache des fichiers hachés arrive avec le build (décision 0005).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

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
      data: { url: new URL(`#publication-${d.id ?? ''}`, base(d.adresse)).href },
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
