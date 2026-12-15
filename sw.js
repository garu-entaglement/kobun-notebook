const CACHE_PREFIX='kobun-notebook-pwa-';
const CACHE=CACHE_PREFIX+'v10';
const ROOT=new URL('./',self.location.href);
const INDEX=new URL('./',ROOT).href;
const ASSETS=['./','manifest.webmanifest','icon-v2-192.png','icon-v2-512.png'];
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.addAll(ASSETS.map(p=>new Request(new URL(p,ROOT),{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await Promise.all((await caches.keys()).filter(k=>k.startsWith(CACHE_PREFIX)&&k!==CACHE).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==ROOT.origin||!url.pathname.startsWith(ROOT.pathname))return;
  const p=url.pathname.slice(ROOT.pathname.length);
  const nav=req.mode==='navigate'&&(p===''||p==='index.html');
  if(!nav&&!['manifest.webmanifest','icon-v2-192.png','icon-v2-512.png'].includes(p))return;
  const key=nav?INDEX:req;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE);
    try{
      const res=await fetch(req);
      if(res.ok){try{await cache.put(key,res.clone())}catch{}return res}
      return (await cache.match(key))||res;
    }catch{return (await cache.match(key))||new Response('Offline',{status:503})}
  })());
});
