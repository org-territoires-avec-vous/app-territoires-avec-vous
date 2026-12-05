// Service worker d’une commune (T05). Sa portée est l’adresse de la commune :
// il ne voit que ses propres pages. Le précache des fichiers hachés et la
// réception des notifications arrivent avec le build (décision 0005) et T13.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
