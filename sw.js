const CACHE='team-chess-shell-v1';
const SHELL=['/','/style.css','/app.js','/manifest.webmanifest'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k))))));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET') return;
  const url=new URL(e.request.url);
  if(url.origin!==location.origin) return;
  e.respondWith(caches.match(e.request).then(cached=>cached||fetch(e.request).then(r=>{
    if(r.ok && (url.pathname==='/'||url.pathname.endsWith('.js')||url.pathname.endsWith('.css'))) {
      const copy=r.clone(); caches.open(CACHE).then(c=>c.put(e.request,copy));
    }
    return r;
  })));
});
