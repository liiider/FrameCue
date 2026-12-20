import {assemble,checkManifest,matchesDigest} from './gallery-codec.js';
import {readEdition,commitEdition,readMedia,readUsage,storeMedia,touchMedia} from './gallery-db.js';
import {listItems} from './store.js';
import {references} from './references.js';

const events=new EventTarget(),available=new Set(),memory=new Map(),pending=new Map();
const empty={manifest:null,parts:new Map(),rows:[]};
let active=empty,modelIndex,restoring,checking,started=false,reachable=false;
let channel;
let staged=new Map();
let message='',storageWarning=false,lastCheck=0,pins=new Set(),connection=0;
const changed=()=>events.dispatchEvent(new Event('change'));
export function watchGallery(listener){
 events.addEventListener('change',listener);
 return ()=>events.removeEventListener('change',listener);
}
export function galleryState(){
 return {edition:active.manifest?.revision||0,rows:active.rows,online:reachable,
   busy:!!checking,warning:message,storageWarning};
}
export const isAvailable=ref=>!ref.remote||available.has(ref.hash);
export const isVisible=ref=>reachable||isAvailable(ref);
export const onlineReference=id=>active.rows.find(r=>r.id===id);

class ServiceUnavailable extends Error {}
async function fetchBytes(url,limit,timeout){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
 try{
   const response=await fetch(url,{cache:'no-store',redirect:'error',signal:controller.signal,
     credentials:'same-origin',referrerPolicy:'no-referrer'});
   if(response.status>=500||response.status===408||response.status===429)throw new ServiceUnavailable();
   if(!response.ok||Number(response.headers.get('content-length'))>limit)throw Error('图库响应异常');
   const reader=response.body?.getReader();
   if(!reader)throw Error('缺少图库内容');
   let total=0;
   const pieces=[];
   while(true){
     const {done,value}=await reader.read();
     if(done)break;
     total+=value.byteLength;
     if(total>limit){await reader.cancel();throw Error('图库资源过大');}
     pieces.push(value);
   }
   const bytes=new Uint8Array(total);
   let at=0;
   for(const piece of pieces){bytes.set(piece,at);at+=piece.byteLength;}
   return bytes.buffer;
 }finally{clearTimeout(timer);}
}

export function localIndex(){
 modelIndex??=fetch('/scene-index.json').then(response=>{
   if(!response.ok)throw Error('本地索引未准备好');
   return response.json();
 }).catch(error=>{modelIndex=null;throw error;});
 return modelIndex;
}
async function readPins(){
 try{
   const plans=await listItems('plan');
   pins=new Set(plans.filter(p=>p.refHash&&Date.parse(p.endAt)>Date.now()).map(p=>p.refHash));
 }catch{storageWarning=true;}
}
export async function refreshPins(){
 await readPins();
 channel?.postMessage('plans');
}
async function refreshUsage(){
 try{
   const items=await readUsage();
   available.clear();
   for(const item of items)available.add(item.hash);
 }catch{storageWarning=true;}
}

// Other windows send invalidations only. Re-read committed data, including
// evictions, instead of trusting the sender or transferring photo bytes.
function listenForChanges(){
 if(channel||!globalThis.BroadcastChannel)return;
 try{channel=new BroadcastChannel('framecue-gallery');}
 catch{return;} // Recheck local storage on foreground and offline transitions.
 channel.onmessage=async({data})=>{
   if(data==='plans')return readPins();
   if(data==='photos'){await refreshUsage();changed();}
   if(data==='edition'){
     try{
       const index=await localIndex();
       const saved=validateEdition(await recover(index),index);
       if(saved.manifest?.revision>(active.manifest?.revision||0)){active=saved;changed();}
     }catch{storageWarning=true;changed();}
   }
 };
}

async function recover(index){
 const saved=await readEdition(index.model);
 if(!saved)return empty;
 const manifest=checkManifest(saved.manifest,index.model);
 return assemble(manifest,saved.parts,()=>{throw Error('本机索引不完整');});
}
function validateEdition(edition,index){
 const baseHashes=new Set(Object.values(index.photos).map(p=>p.hash));
 const sources=new Set(references.map(ref=>ref.source));
 const titles=new Set(references.map(ref=>ref.title));
 if(edition.rows.some(r=>baseHashes.has(r.hash)||sources.has(r.source)||titles.has(r.title.trim())))throw Error('扩展图库与基础图库重复');
 return edition;
}
export function restoreGallery(){
 restoring??=(async()=>{
   try{
     await Promise.all([readPins(),refreshUsage()]);
     const index=await localIndex();
     active=validateEdition(await recover(index),index);
   }catch{message='本机图库索引未就绪';}
   changed();
 })();
 return restoring;
}

async function refresh(epoch){
 await restoreGallery();
 if(epoch!==connection||navigator.onLine===false)return;
 let responded=false;
 try{
   const index=await localIndex();
   const raw=await fetchBytes('/catalog/current.json',65536,4500);
   responded=true;
   const manifest=checkManifest(JSON.parse(new TextDecoder().decode(raw)),index.model,active.manifest);
   if(epoch!==connection)return;
   if(active.manifest?.revision!==manifest.revision){
     // A retry can reuse verified parts of an interrupted update in this tab.
     // A complete, validated edition is still required for persistent storage.
     const previous=new Map([...staged,...active.parts]);
     staged=new Map();
     const candidate=await assemble(manifest,previous,batch=>{
       if(epoch!==connection)throw Error('连接已变化');
       return fetchBytes('/catalog/batches/'+batch.sha+'.bin',batch.size,20000);
     },staged);
     validateEdition(candidate,index);
     if(epoch!==connection)return;
     let committed;
     try{committed=await commitEdition(candidate);}
     catch{storageWarning=true;}
     // A different tab may have won the commit. Never replace its newer data.
     const latest=committed===false?validateEdition(await recover(index),index):candidate;
     if(committed)channel?.postMessage('edition');
     if(epoch!==connection)return;
     if(!latest.manifest||latest.manifest.revision<manifest.revision)throw Error('图库版本冲突');
     if(latest.manifest.revision>=(active.manifest?.revision||0))active=latest;
   }
   staged=new Map();
   message='';
   reachable=true;
 }catch{
   if(epoch!==connection)return;
   message=responded?'更新未完成，沿用上次图库':'暂时无法连接图库';
   reachable=responded&&!!active.manifest;
 }
}

export function syncGallery(){
 if(checking)return checking;
 const epoch=connection;
 lastCheck=Date.now();
 const job=refresh(epoch).finally(()=>{
   if(checking===job){checking=null;changed();}
 });
 checking=job;
 changed();
 return job;
}
function disconnected(notice=''){
 connection++;checking=null;reachable=false;message=notice;changed();
}
export function startGallery(){
 if(started)return;
 started=true;
 listenForChanges();
 const recheck=async()=>{await Promise.all([readPins(),refreshUsage()]);changed();};
 window.addEventListener('offline',()=>{disconnected();void recheck();});
 window.addEventListener('online',()=>syncGallery());
 window.addEventListener('pagehide',()=>{channel?.close();channel=null;});
 window.addEventListener('pageshow',event=>{
   if(event.persisted){listenForChanges();void recheck();syncGallery();}
 });
 document.addEventListener('visibilitychange',()=>{
   if(document.visibilityState==='hidden')return;
   void recheck();
   if(Date.now()-lastCheck>15000)syncGallery();
 });
 window.setInterval(()=>{
   if(document.visibilityState==='visible'&&Date.now()-lastCheck>=(reachable&&!message?600000:60000))syncGallery();
 },60000);
 syncGallery();
}

// No URL from catalog data is fetched. Only validated, content-addressed
// resources on this origin can enter the app's bounded offline cache.
function remember(hash,blob){
 memory.delete(hash);memory.set(hash,blob);
 while(memory.size>12)memory.delete(memory.keys().next().value);
}
async function loadPhoto(ref,thumbnail,hash){
 const expected=thumbnail?ref.thumbSize:ref.size;
 let stored;
 if(available.has(hash)){
   try{stored=await readMedia(hash);}
   catch{storageWarning=true;}
   if(stored?.byteLength===expected&&await matchesDigest(stored,hash)){
     touchMedia(hash).catch(()=>{storageWarning=true;});
     return new Blob([stored],{type:'image/jpeg'});
   }
   available.delete(hash);
 }
 if(!reachable)throw Error('这张参考图尚未下载');
 let bytes;
 const epoch=connection;
 try{
   bytes=await fetchBytes('/catalog/'+(thumbnail?'preview':'media')+'/'+hash+'.jpg',expected,thumbnail?6000:10000);
 }catch(error){
   // A single bad file should not disable an otherwise reachable server.
   if((error instanceof ServiceUnavailable||error.name==='TypeError'||error.name==='AbortError')&&epoch===connection&&reachable){
     disconnected('暂时无法连接图库，已切换到本机。');
   }
   throw error;
 }
 if(bytes.byteLength!==expected||!await matchesDigest(bytes,hash))throw Error('图片校验失败');
 const blob=new Blob([bytes],{type:'image/jpeg'});
 try{
   const evicted=await storeMedia(hash,bytes,pins);
   if(evicted===null){storageWarning=true;return blob;}
   for(const digest of evicted)available.delete(digest);
   available.add(hash);
   if(!thumbnail||evicted.length)channel?.postMessage('photos');
 }catch{storageWarning=true;}
 return blob;
}

export async function galleryPhoto(ref,thumbnail=false){
 if(!ref.remote)throw Error('未知图片来源');
 if(thumbnail&&isAvailable(ref))thumbnail=false;
 const hash=thumbnail?ref.thumbHash:ref.hash;
 if(memory.has(hash))return memory.get(hash);
 if(!pending.has(hash)){
   const job=loadPhoto(ref,thumbnail,hash).then(blob=>{remember(hash,blob);return blob;})
     .finally(()=>pending.delete(hash));
   pending.set(hash,job);
 }
 return pending.get(hash);
}
