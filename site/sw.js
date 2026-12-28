const C='flood-v97',SHELL=['./','./index.html','./data_cache.js','./app.js','./editor_gate.js','./app.css','./reports.js','./report_rules.js','./tap_basin.js','./tap.js','./flow_marker.js','./flow_status.js','./collapse.js','./manifest.json','./icon-192.png','./icon-512.png','./vendor/leaflet.js','./vendor/leaflet.css','./accessibility.html','./privacy.html','./terms.html','./credits.html','./legal.css','./preview.js','./preview/themes/oasis.css','./preview/layouts/deck.css','./preview/layouts/deck.js','./preview/radar.css','./preview/radar.js','./preview/fonts/VarelaRound-Regular.ttf'];
// MapLibre files are big (about 370 KB gzipped) and only the vector topo basemap needs them, so they are not part of the install-time shell. They are cached on first use, cache-first, in a cache named by the library version (kept across app version bumps).
const V='flood-vendor-maplibre-5.24.1';
self.addEventListener('install',e=>e.waitUntil((async()=>{
 const c=await caches.open(C);
 await Promise.all(SHELL.map(async u=>{
  const r=await fetch(u,{cache:'no-cache'});
  if(!r.ok)throw new Error('sw shell '+u);
  await c.put(u,r);
 }));
 await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!=C&&x!=V).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
// Same-origin only. Basemap tiles stay a direct browser request so the provider sees the page referrer.
self.addEventListener('fetch',e=>{
 if(e.request.method!='GET')return;
 const url=new URL(e.request.url);
 if(url.origin!==self.location.origin)return;
 if(/\/vendor\/(maplibre-gl|leaflet-maplibre-gl)[^\/]*$/.test(url.pathname)){
  e.respondWith(caches.open(V).then(c=>c.match(e.request).then(h=>h||fetch(e.request).then(r=>{if(r.ok)c.put(e.request,r.clone());return r}))));
  return;
 }
 // ?v= and ?refresh= are the map refresh button. Fetch them with no-store and do not keep that response.
 const fresh=url.searchParams.has('v')||url.searchParams.has('refresh');
 e.respondWith(fetch(e.request,{cache:fresh?'no-store':'no-cache'}).then(r=>{
  if(!fresh){const k=r.clone();caches.open(C).then(c=>c.put(e.request,k));}
  return r;
 }).catch(()=>{
  if(!fresh)return caches.match(e.request);
  const plain=new URL(url.href);
  plain.searchParams.delete('v');
  plain.searchParams.delete('refresh');
  return caches.match(plain.href);
 }));
});
self.addEventListener('push',e=>{
 let title='התראת שיטפון',body='';
 try{const raw=e.data?e.data.json():{};
  if(raw&&typeof raw.title==='string')title=raw.title.replace(/[\r\n]/g,' ').slice(0,120);
  if(raw&&typeof raw.body==='string')body=raw.body.replace(/[\r\n]/g,' ').slice(0,240);
 }catch(_){}
 const dest=new URL('./#alerts',self.registration.scope).href;
 const settings=new URL('./#set',self.registration.scope).href;
 e.waitUntil(self.registration.showNotification(title,{body:body,icon:'./icon-192.png',badge:'./icon-192.png',dir:'rtl',lang:'he',data:{url:dest,settings:settings},vibrate:[200,100,200],actions:[{action:'unsubscribe',title:'בטל התראות'}]}));
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 const scope=self.registration.scope;
 const data=e.notification.data||{};
 const raw=e.action==='unsubscribe'?(data.settings||'./#set'):(data.url||'./#alerts');
 let target=new URL(e.action==='unsubscribe'?'./#set':'./#alerts',scope).href;
 try{const u=new URL(raw,scope);if(u.origin===new URL(scope).origin)target=u.href;}catch(_){}
 e.waitUntil((async()=>{
  const list=await clients.matchAll({type:'window',includeUncontrolled:true});
  for(const c of list){
   if(c.url.indexOf(new URL(scope).origin)===0){
    if(c.navigate)await c.navigate(target);
    if(c.focus)await c.focus();
    return;
   }
  }
  await clients.openWindow(target);
 })());
});
