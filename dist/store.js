let opening;
function database(){
  if(opening)return opening;
  opening=new Promise((resolve,reject)=>{
    let abandoned=false;
    const request=indexedDB.open('framecue-fieldbook',3);
    request.onupgradeneeded=()=>{
      const db=request.result;
      const items=db.objectStoreNames.contains('items')?request.transaction.objectStore('items'):db.createObjectStore('items',{keyPath:'id'});
      if(!items.indexNames.contains('kind'))items.createIndex('kind','kind');
      if(!db.objectStoreNames.contains('media'))db.createObjectStore('media');
      if(!db.objectStoreNames.contains('scans'))db.createObjectStore('scans',{keyPath:'id'}).createIndex('updated','updated');
    };
    request.onsuccess=()=>{
      const db=request.result;
      if(abandoned){db.close();return;}
      db.onversionchange=()=>{db.close();opening=null;};
      db.onclose=()=>{opening=null;};resolve(db);
    };
    request.onerror=()=>reject(request.error);
    request.onblocked=()=>{abandoned=true;reject(Error('请关闭其他取个景页面后重试'));};
  }).catch(e=>{opening=null;throw e;});
  return opening;
}
async function perform(store,mode,op){
  const db=await database();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(store,mode),req=op(tx.objectStore(store));
    if(req)req.onerror=()=>reject(req.error||Error('无法读写本机存储'));
    tx.oncomplete=()=>resolve(req?.result);
    tx.onerror=e=>reject(e.target.error||tx.error||Error('本机存储出错'));
    tx.onabort=()=>reject(tx.error||Error('写入中断'));
  });
}
function asBlob(value){
 if(!value||value instanceof Blob)return value;
 if(value.bytes instanceof ArrayBuffer)return new Blob([value.bytes],{type:value.type||'image/jpeg'});
 return value;
}
async function pack(blob){
 return {bytes:await blob.arrayBuffer(),type:blob.type||'image/jpeg'};
}
export const itemIds=kind=>perform('items','readonly',s=>s.index('kind').getAllKeys(kind));
export async function listItems(kind){
 const items=await perform('items','readonly',s=>kind?s.index('kind').getAll(kind):s.getAll());
 return items.sort((a,b)=>b.created-a.created).map(item=>({...item,thumb:asBlob(item.thumb),image:asBlob(item.image)}));
}
export async function saveItem(item){
 if(!item.image)return perform('items','readwrite',s=>s.put(item));
 // Keep byte conversion outside the transaction so an asynchronous read cannot
 // allow WebKit to auto-commit before the image and its metadata are written.
 const [image,thumb]=await Promise.all([pack(item.image),item.thumb?pack(item.thumb):null]);
 const {image:_image,...metadata}=item;
 const db=await database();
 return new Promise((resolve,reject)=>{
   const tx=db.transaction(['items','media'],'readwrite');
   tx.objectStore('items').put({...metadata,thumb});
   tx.objectStore('media').put(image,item.id);
   tx.oncomplete=()=>resolve(item.id);
   tx.onerror=e=>reject(e.target.error||tx.error||Error('保存失败'));
   tx.onabort=()=>reject(tx.error||Error('保存中断'));
 });
}
export async function getItem(id){
 const db=await database();
 return new Promise((resolve,reject)=>{
   const tx=db.transaction(['items','media'],'readonly');
   const info=tx.objectStore('items').get(id),image=tx.objectStore('media').get(id);
   tx.oncomplete=()=>{
     const row=info.result;
     resolve(row?{...row,image:asBlob(image.result||row.image),thumb:asBlob(row.thumb)}:undefined);
   };
   tx.onerror=e=>reject(e.target.error||tx.error||Error('读取失败'));
   tx.onabort=()=>reject(tx.error||Error('读取中断'));
 });
}
export const hasItem=id=>perform('items','readonly',s=>s.getKey(id)).then(Boolean);
// Update metadata in one transaction. A deletion in another tab must never
// be undone by a slow image analysis finishing after the reference is gone.
export function saveRefFeatures(id,features){
  return perform('items','readwrite',store=>{
    const current=store.get(id);
    current.onsuccess=()=>{
      if(current.result?.kind==='ref')store.put({...current.result,features});
    };
  });
}
export async function removeItem(id){
 const db=await database();
 return new Promise((resolve,reject)=>{
   const tx=db.transaction(['items','media'],'readwrite');
   tx.objectStore('items').delete(id);tx.objectStore('media').delete(id);
   tx.oncomplete=resolve;
   tx.onerror=e=>reject(e.target.error||tx.error||Error('删除失败'));
   tx.onabort=()=>reject(tx.error||Error('删除中断'));
 });
}
export const readScan=id=>perform('scans','readonly',s=>s.get(id)).then(row=>row?.results||[]);
export function saveScan(id,results){
  return perform('scans','readwrite',s=>{
    if(!results.length)return s.delete(id);
    const req=s.put({id,results,updated:Date.now()});
    // Retain the latest four sessions. Walk keys only so pruning never loads images.
    const keys=s.index('updated').openKeyCursor(null,'prev');let retained=0;
    keys.onsuccess=()=>{const c=keys.result;if(!c)return;if(++retained>4)s.delete(c.primaryKey);c.continue();};
    return req;
  });
}
export function newId(){return globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);}
