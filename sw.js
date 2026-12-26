// Copia local de la app para que funcione sin conexión.
// Cambia VERSION cada vez que subas cualquier archivo nuevo (index.html, core.js o un módulo).
const VERSION = 'sat-v48';
const FILES = ['./', './index.html', './privacidad.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png',
  './js/lib-html2pdf.js', './js/lib-supabase.js', './js/lib-qrcode.js', './js/lib-niimblue.js',
  './js/core.js', './js/mod-facturas.js', './js/mod-usados.js', './js/mod-gastos.js', './js/mod-recogidas.js', './js/mod-historial.js', './js/mod-seguridad.js', './js/mod-datos.js', './js/mod-verifactu.js', './js/mod-etiquetas.js', './js/mod-reconocedor.js', './js/mod-control.js'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  // Red primero (para recibir actualizaciones); si no hay conexión, la copia guardada.
  e.respondWith(
    fetch(e.request).then(r => { const c = r.clone(); caches.open(VERSION).then(ca => ca.put(e.request, c)); return r; })
      .catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});
