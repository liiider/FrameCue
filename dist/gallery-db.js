// Separate from framecue-fieldbook. Evicting remote JPEGs must never evict
// the user's photos, imported references, crops or plans.
let opening;
function db(){
 if(opening)return opening;
 opening=new Promise((resolve,reject)=>{
   const request=indexedDB.open('framecue-gallery',1);
   request.onupgradeneeded=()=>{
     for(const name of ['editions','media','usage'])request.result.createObjectStore(name);
   };
   request.onsuccess=()=>{
     const database=request.result;
     database.onversionchange=()=>{database.close();opening=null;};
     database.onclose=()=>{opening=null;};
     resolve(database);
   };
   request.onerror=()=>reject(request.error);
 }).catch(e=>{opening=null;throw e;});
 return opening;
}
async function run(names,mode,operation){
 const database=await db();
 return new Promise((resolve,reject)=>{
   const tx=database.transaction(names,mode);
   let result;
   tx.oncomplete=()=>resolve(result);
   tx.onabort=()=>reject(tx.error||Error('图库写入中断'));
   tx.onerror=()=>reject(tx.error||Error('图库存储暂不可用'));
   operation(name=>tx.objectStore(name),v=>{result=v;});
 });
}
function read(name,key){
 return run([name],'readonly',(store,done)=>{
   const request=store(name).get(key);
   request.onsuccess=()=>done(request.result);
 });
}
export const readEdition=model=>read('editions',model);
export const readMedia=hash=>read('media',hash);
export const readUsage=()=>run(['usage'],'readonly',(store,done)=>{
 const request=store('usage').getAll();
 request.onsuccess=()=>done(request.result);
});

// A single IDB commit changes the visible version. Recheck after downloading
// in case another tab finished updating first.
export function commitEdition({manifest,parts}){
 return run(['editions'],'readwrite',(store,done)=>{
   const table=store('editions'),previous=table.get(manifest.model);
   previous.onsuccess=()=>{
     const latest=previous.result?.manifest;
     if(latest&&(latest.revision>manifest.revision||
        (latest.revision===manifest.revision&&JSON.stringify(latest.batches)!==JSON.stringify(manifest.batches)))){
       done(false);return;
     }
     table.put({manifest,parts},manifest.model);
     done(true);
   };
 });
}
export function chooseEvictions(items,budget,protectedHashes){
 let used=items.reduce((sum,x)=>sum+x.size,0);
 const victims=[];
 for(const item of [...items].sort((a,b)=>a.touched-b.touched)){
   if(used<=budget)break;
   if(protectedHashes.has(item.hash))continue;
   victims.push(item.hash);used-=item.size;
 }
 return used>budget?null:victims;
}
export function touchMedia(hash){
 return run(['usage'],'readwrite',store=>{
   const table=store('usage'),entry=table.get(hash);
   entry.onsuccess=()=>{
     if(entry.result)table.put({...entry.result,touched:Date.now()},hash);
   };
 });
}
export function storeMedia(hash,bytes,pins,budget=150*1024*1024){
 return run(['usage','media'],'readwrite',(store,done)=>{
   const history=store('usage'),media=store('media'),request=history.getAll();
   request.onsuccess=()=>{
     const victims=chooseEvictions(request.result.filter(x=>x.hash!==hash),budget-bytes.byteLength,pins);
     if(victims===null){done(null);return;}
     for(const id of victims){history.delete(id);media.delete(id);}
     history.put({hash,size:bytes.byteLength,touched:Date.now()},hash);
     media.put(bytes,hash);
     done(victims);
   };
 });
}
