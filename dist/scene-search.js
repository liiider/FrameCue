import {references} from './references.js';
import {canvas,decode} from './imaging.js';
import {galleryMean,layoutSignature,makeRanking,rankPrepared} from './layout-match.js';
import {galleryState,galleryPhoto,isAvailable,isVisible,localIndex,restoreGallery} from './remote-gallery.js';
import {listItems,saveRefFeatures} from './store.js';
import {side,dimensions} from './scene-model.js';

const memo=new WeakMap();
let catalog,weightFile,expiry;
async function resource(path,signal){
  const response=await fetch(path,{signal});
  if(!response.ok)throw Error('参考资源未就绪');
  return response;
}
async function loadCatalog(signal){
  if(catalog)return catalog;
  const index=await localIndex();
  signal.throwIfAborted();
  if(!/^[a-f0-9]{64}$/.test(index.model))throw Error('索引版本不正确');
  const entries=references.map(r=>{
    const {vector,layout}=index.photos[r.id];
    if(!usable({vector,layout}))throw Error('图库索引不完整');
    return {...r,vector,layout};
  });
  catalog={entries,mean:galleryMean(entries),version:index.model};
  return catalog;
}

let prepared;
async function matchingPhotos(query,entries,mean,personal,signal,onFirst){
  const {rows,online,busy}=galleryState();
  if(prepared?.rows!==rows){
    prepared={rows,ranking:makeRanking([...entries,...rows],mean)};
  }
  const ranking=prepared.ranking,failed=new Set();
  const select=include=>rankPrepared(query,ranking,{include,personal,diverse:rows.length>0});
  let hits=select(isVisible);
  const ready=new Map();
  // Only the selected photos transfer. A slow alternative must not prevent
  // someone opening the best match while the scene is still in front of them.
  async function ensure(hit){
    const ref=hit.ref;
    if(!ref.remote||ready.has(ref.id))return;
    try{ready.set(ref.id,await galleryPhoto(ref));}
    catch{failed.add(ref.id);}
  }
  const hydrated=hit=>hit.ref.remote?{...hit,ref:{...hit.ref,thumb:ready.get(hit.ref.id)}}:hit;
  const requests=hits.map(ensure);
  if(hits.length>1){
    await requests[0];
    signal.throwIfAborted();
    if(!failed.has(hits[0].ref.id)&&hits.slice(1).some(h=>h.ref.remote&&!ready.has(h.ref.id))){
      onFirst(hydrated(hits[0]));
    }
  }
  await Promise.all(requests);
  signal.throwIfAborted();
  // Keep successfully downloaded matches in the same order. Re-score the
  // local library only if none of the requested photos were usable.
  const fallback=failed.size>0&&failed.size===hits.length;
  if(fallback){
    hits=select(ref=>isAvailable(ref)&&!failed.has(ref.id));
    await Promise.all(hits.map(ensure));
    signal.throwIfAborted();
  }
  const visible=hits.filter(h=>!failed.has(h.ref.id)).map(hydrated);
  const warning=fallback?'下载失败，已改用本机图库匹配。':failed.size?'部分参考未能下载，仅显示可打开的照片。':
    !online&&busy?'正在检查扩展图库，先看本机结果。':!online&&rows.length?'当前只匹配本机已有的照片。':'';
  return {hits:visible,warning};
}
function usable(features){
  const valid=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(Number.isFinite);
  return valid(features?.vector,dimensions)&&valid(features.layout?.tones,15)&&
    valid(features.layout?.light,16)&&valid(features.layout?.edges,16);
}

async function pixelsOf(src){
  const image=await decode(src),surface=canvas(side,side);
  const ctx=surface.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0,side,side);
  return ctx.getImageData(0,0,side,side).data;
}

// Keep a short-lived immutable copy between scans, including LAN previews
// where service workers are unavailable. Each scan still owns its worker.
async function encoder(signal,version){
  const fresh=!weightFile;
  const file=weightFile||await (await resource('/model/mobile.bin',signal)).blob();
  let bytes=await file.arrayBuffer();
  if(fresh&&globalThis.crypto?.subtle){
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    const hash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
    if(hash!==version){
      catalog=null;
      throw Error('模型与索引不一致');
    }
  }
  signal.throwIfAborted();
  const worker=new Worker('/scene-worker.js',{type:'module'});
  weightFile=file;
  clearTimeout(expiry);
  expiry=setTimeout(()=>{weightFile=null;},120000);
  function infer(pixels){
    signal.throwIfAborted();
    return new Promise((resolve,reject)=>{
      const stop=()=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);};
      const cancel=()=>{stop();reject(Error('匹配中断'));};
      const timer=setTimeout(cancel,12000);
      signal.addEventListener('abort',cancel,{once:true});
      worker.onerror=cancel;
      worker.onmessage=({data})=>{
        stop();
        if(data.vector?.length===dimensions&&data.vector.every(Number.isFinite))resolve(data.vector);
        else{
          weightFile=null;
          reject(Error('模型不可用'));
        }
      };
      worker.postMessage({bytes,pixels},bytes?[bytes,pixels.buffer]:[pixels.buffer]);
      bytes=null;
    });
  }
  return {infer,close:()=>worker.terminate()};
}

async function personalEntries(version,engine,signal){
  let items;
  try{items=await listItems('ref');}
  catch{return {personal:[],warning:'未能读取本机参考，仅匹配内置图库。'};}
  const personal=[];
  let warning='';
  for(const item of items){
    signal.throwIfAborted();
    const thumb=item.thumb||item.image;
    if(!thumb){warning='部分导入的参考图无法读取。';continue;}
    let features=item.features;
    if(features?.version!==version||!usable(features)){
      let pixels;
      try{pixels=await pixelsOf(thumb);}
      catch{warning='部分导入的参考图无法读取。';continue;}
      const layout=layoutSignature(pixels,side,side);
      features={layout,vector:await engine.infer(pixels),version};
      try{await saveRefFeatures(item.id,features);}
      catch{warning='本次匹配仍可用，重新打开后需要再次分析导入的图片。';}
    }
    personal.push({...item,thumb,...features});
  }
  return {personal,warning};
}

export async function searchScenes(candidates,signal,onMatch,{includePersonal=true}={}){
  const load=new AbortController();
  const abort=()=>load.abort();
  const timeout=setTimeout(abort,60000);
  signal.addEventListener('abort',abort,{once:true});
  /** @type {Awaited<ReturnType<typeof encoder>> | undefined} */
  let engine;
  try{
    signal.throwIfAborted();
    const {entries,version,mean}=await loadCatalog(load.signal);
    const lazy={infer:async pixels=>{
      engine??=await encoder(load.signal,version);
      clearTimeout(timeout);
      return engine.infer(pixels);
    }};
    const {personal,warning}=includePersonal?await personalEntries(version,lazy,signal):{personal:[],warning:''};
    await restoreGallery();
    for(const candidate of candidates){
      signal.throwIfAborted();
      let query=memo.get(candidate);
      if(!query){
        const source=await pixelsOf(candidate.overview||candidate.src);
        const crop=candidate.overview?await pixelsOf(candidate.src):source;
        const layout=layoutSignature(crop,side,side);
        // A tight recommended crop may cut out scene context.
        layout.tones=layoutSignature(source,side,side).tones;
        const vector=await lazy.infer(source);
        query={vector,layout,ratio:candidate.ratio};
        memo.set(candidate,query);
      }
      signal.throwIfAborted();
      const matches=await matchingPhotos(query,entries,mean,personal,signal,hit=>onMatch(candidate,[hit],warning,true));
      onMatch(candidate,matches.hits,[warning,matches.warning].filter(Boolean).join(' '));
    }
  }finally{
    clearTimeout(timeout);
    signal.removeEventListener('abort',abort);
    engine?.close();
  }
}
