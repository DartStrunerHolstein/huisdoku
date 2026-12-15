// Bewaart Huisdoku op het toestel, zodat het ook zonder internet werkt. Verander VERSIE bij elke nieuwe upload.
const VERSIE='huisdoku-7c2e5b19d4',BASIS=['./','manifest.json','icoon-192.png','icoon-512.png','icoon-180.png','letters/comic-relief-700.woff','letters/inter-400.woff','letters/inter-600.woff','letters/inter-800.woff'];
self.addEventListener('install',e=>e.waitUntil(caches.open(VERSIE).then(c=>c.addAll(BASIS)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(n=>n.startsWith('huisdoku-')&&n!==VERSIE).map(n=>caches.delete(n)))).then(()=>self.clients.claim())));
const haal=async q=>{const a=await fetch(q);if(a.ok||a.type==='opaque'){const c=await caches.open(VERSIE);c.put(q,a.clone())}return a};
// beheer.html en andere losse pagina's gaan altijd gewoon over het net en worden niet bewaard
self.addEventListener('fetch',e=>{const q=e.request,u=new URL(q.url);if(q.method!=='GET'||/\/api\//.test(u.pathname)||/\.html$/.test(u.pathname)&&!/\/index\.html$/.test(u.pathname))return;
 // de pagina: eerst het net (hooguit 3 seconden), anders de bewaarde versie
 if(q.mode==='navigate'){e.respondWith((async()=>{const oud=()=>caches.match('./',{ignoreSearch:true});try{return await Promise.race([fetch(q).then(async a=>{if(a.ok)(await caches.open(VERSIE)).put('./',a.clone());return a}),new Promise((_,n)=>setTimeout(n,3000))])}catch(_){return await oud()||Response.error()}})());return}
 if(u.origin===location.origin)e.respondWith(caches.match(q).then(a=>a||haal(q)))});
