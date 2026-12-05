// Service worker d’une commune (T05, T13). Sa portée est l’adresse de la
// commune : il ne voit que ses propres pages et ne reçoit que ses notifications.
// Le précache des fichiers hachés arrive avec le build (décision 0005).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = {}; }
  if (!d.titre) return;
  e.waitUntil(self.registration.showNotification(d.titre, {
    body: d.corps ?? '',
    icon: new URL('icone.svg', self.registration.scope).href,
    data: { url: new URL(`#publication-${d.id ?? ''}`, self.registration.scope).href },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url ?? self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((fenetres) => {
    const ouverte = fenetres.find((f) => f.url.startsWith(self.registration.scope));
    return ouverte ? ouverte.navigate(url).then((f) => f?.focus()) : self.clients.openWindow(url);
  }));
});
