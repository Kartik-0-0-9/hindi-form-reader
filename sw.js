// Keeps the app's own files on the phone so it works without internet.
// It stores only the app's files, never photos or read text.
// Change CACHE whenever any file changes, so phones fetch the new version.
const CACHE = 'form-saathi-v3';
const CORE = ['./', './index.html', './app.js', './prep.js', './ocrcore.js', './glossary.js', './manifest.json',
  './icon.png', './icon-192.png', './sample.jpg', './vendor/tesseract.min.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// The reader's large files (about 8 MB) are kept the first time they are used,
// so the phone downloads only the engine version it needs.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok && url.pathname.includes('/vendor/')) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  })));
});
