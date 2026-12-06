const cacheName='framecue-shell-9c8cb89fd9ed';
const files=["/app.css","/app.js","/camera.js","/export-photo.js","/field-home.css","/field-theme.css","/field-tips.js","/imaging.js","/index.html","/layout-match.js","/manifest.webmanifest","/media/china.jpg","/media/ice.jpg","/media/icon-180.png","/media/icon-192.png","/media/icon-512.png","/media/pier.jpg","/media/ridge.jpg","/media/sea.jpg","/media/street.jpg","/motion.css","/photo-look.js","/planner.css","/planner.js","/references.js","/store.js","/ui.js","/video.js","/viewfinder.css"];
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(files.map(url=>new Request(url,{cache:'reload'})))));
});
// The new generation waits for older tabs to close. A shoot in progress must
// keep the same scripts and layout through review and save.
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys()){
    if(name.startsWith('framecue-shell-')&&name!==cacheName)await caches.delete(name);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==location.origin)return;
  const shell=url.pathname==='/'||url.pathname==='/index.html';
  if(!shell&&!files.includes(url.pathname))return;
  event.respondWith((async()=>{
    const cache=await caches.open(cacheName);
    return (await cache.match(shell?'/index.html':url.pathname))||fetch(request);
  })());
});