const cacheName='framecue-shell-__BUILD__';
const photoCache='framecue-gallery-__GALLERY__';
const modelCache='framecue-model-__MODEL__';
const files=/*__URLS__*/[];
const integrity=/*__INTEGRITY__*/{};
const model='/model/mobile.bin';
const core=files.filter(url=>url!==model&&(!url.endsWith('.jpg')||url==='/media/ice.jpg'));
const photos=files.filter(url=>url!==model&&!core.includes(url));
const cacheFor=path=>path===model?modelCache:photos.includes(path)?photoCache:cacheName;
const checked=(url,cache)=>new Request(url,{cache,integrity:integrity[url]});
const pending=new Map();
let preparing;
self.addEventListener('install',event=>{
  // The shell can start even if large downloads have to be retried later.
  event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(core.map(url=>checked(url,'reload')))));
});

function fill(store,path){
  if(!pending.has(path)){
    const job=store.addAll([checked(path,'no-cache')]).finally(()=>pending.delete(path));
    pending.set(path,job);
  }
  return pending.get(path);
}

async function prepare(){
  const stores=new Map();
  const present=new Set();
  for(const [name,paths] of [[cacheName,core],[photoCache,photos],[modelCache,[model]]]){
    const store=await caches.open(name);
    stores.set(name,store);
    for(const req of await store.keys()){
      const path=new URL(req.url).pathname;
      if(paths.includes(path))present.add(path);
    }
  }
  const queue=[model,...core,...photos].filter(url=>!present.has(url));
  async function download(){
    while(queue.length){
      const path=queue.shift();
      try{
        await fill(stores.get(cacheFor(path)),path);
        present.add(path);
      }catch{
        // Count it as missing below. Retry only on reconnect or a user request.
      }
    }
  }
  await Promise.all(Array.from({length:4},download));
  return {ready:files.every(url=>present.has(url)),count:files.filter(url=>present.has(url)).length,total:files.length};
}
self.addEventListener('message',event=>{
  if(event.data!=='prepare-offline')return;
  preparing??=prepare().finally(()=>{preparing=null;});
  event.waitUntil(preparing.then(
    result=>event.ports[0]?.postMessage(result),
    ()=>event.ports[0]?.postMessage({ready:false})
  ));
});
// The new generation waits for older tabs to close. A shoot in progress must
// keep the same scripts and layout through review and save.
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const name of await caches.keys()){
    if(name.startsWith('framecue-shell-')&&name!==cacheName)await caches.delete(name);
    if(name.startsWith('framecue-gallery-')&&name!==photoCache)await caches.delete(name);
    if(name.startsWith('framecue-model-')&&name!==modelCache)await caches.delete(name);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==location.origin)return;
  const shell=url.pathname==='/'||url.pathname==='/index.html';
  if(!shell&&!files.includes(url.pathname))return;
  event.respondWith((async()=>{
    const path=shell?'/index.html':url.pathname;
    try{
      const cache=await caches.open(cacheFor(path));
      const hit=await cache.match(path);
      if(hit)return hit;
      // Join a background download already underway instead of transferring
      // the whole model again when a user starts scanning during installation.
      await fill(cache,path);
      const restored=await cache.match(path);
      if(restored)return restored;
    }catch{
      // Cache quota or disabled storage must not block an online session.
    }
    return fetch(checked(path,'no-cache'));
  })());
});
