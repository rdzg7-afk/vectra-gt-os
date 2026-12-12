// Cache offline do app (a telemetria nunca depende de rede). Troque VERSION a cada deploy.
const VERSION = 'vgt-4.0.0';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'public/icon.svg', 'public/icon-180.png', 'src/main.js', 'src/styles/app.css',
  'src/telemetry/store.js', 'src/telemetry/compute.js', 'src/obd/ble.js', 'src/obd/engine.js', 'src/obd/link.js', 'src/obd/elm327.js', 'src/obd/pids.js', 'src/obd/commands.js',
  'src/calculations/fuel.js', 'src/calculations/gear.js', 'src/calculations/range.js', 'src/calculations/tire.js', 'src/calculations/kinematics.js',
  'src/gps/gps.js', 'src/hud/hud.js', 'src/storage/config.js', 'src/storage/cloud.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== VERSION).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
