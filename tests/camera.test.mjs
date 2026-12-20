import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze,frameRect,cover,similar} from '../dist/imaging.js';
import {sampleClip} from '../dist/video.js';
import {mountCamera} from '../dist/camera.js';

function globalForTest(t,key,value){
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{value,configurable:true});
  t.after(()=>{if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];});
}

test('visible crop stays inside the source at each zoom and pan limit',()=>{
  for(const [w,h] of [[1440,1080],[1080,1920],[3600,700]]){
    for(const ratio of [.8,1,1.5])for(const zoom of [1,1.6,3])for(const x of [-1,.5,2]){
      const [sx,sy,sw,sh]=frameRect(w,h,ratio,zoom,x,x);
      assert.ok(sx>=0&&sy>=0&&sw+sx<=w+1e-9&&sh+sy<=h+1e-9);
      assert.ok(Math.abs(sw/sh-ratio)<1e-9);
    }
  }
});
test('the JPEG crop is the exact selected view, including offset on a static photo',t=>{
  const calls=[];
  globalForTest(t,'document',{createElement:()=>({getContext:()=>({drawImage:(...args)=>calls.push(args)})})});
  const src={naturalWidth:1920,naturalHeight:1080},rect=frameRect(1920,1080,.8,2,.75,.1);
  const preview=cover(src,.8,280,rect),saved=cover(src,.8,2400,rect);
  assert.deepEqual(calls[0].slice(1,5),calls[1].slice(1,5));
  assert.deepEqual(calls[1].slice(1,5),rect);
  assert.ok(saved.width>preview.width);
});
test('black, white and featureless frames never produce a composition',t=>{
  let pixel=()=>0;
  globalForTest(t,'document',{createElement:()=>({getContext:()=>({drawImage(){},getImageData(){
    const data=new Uint8ClampedArray(64*48*4);
    for(let i=0;i<64*48;i++){const value=pixel(i%64,Math.floor(i/64));data.set([value,value,value,255],i*4);}
    return {data};
  }})})});
  for(const value of [0,3,100,248,255]){
    pixel=()=>value;
    assert.equal(analyze({width:640,height:480}),null);
  }
  pixel=(x,y)=>x>10&&x<25&&y>9&&y<36?185:60;
  const result=analyze({width:640,height:480});
  assert.ok(result.rect[2]>0&&result.guide&&result.cue);
  assert.ok(similar(result.signature,result.signature));
  assert.equal(similar(result.signature,[0]),false);
});

class Clip extends EventTarget{
  constructor(duration=88){super();this.duration=duration;this.seeks=[];}
  load(){if(this.src)queueMicrotask(()=>this.dispatchEvent(new Event('loadedmetadata')));}
  set currentTime(t){this.seeks.push(t);queueMicrotask(()=>this.dispatchEvent(new Event('seeked')));}
  pause(){this.paused=true;}
  removeAttribute(){delete this.src;}
}
test('video scanning samples the end of long clips and frees the media element',async t=>{
  const clip=new Clip();
  globalForTest(t,'document',{createElement:()=>clip});
  let count=0;
  await sampleClip(new Blob(['test']),()=>count++,new AbortController().signal);
  assert.equal(count,14);assert.ok(clip.seeks.at(-1)>80);
  assert.ok(clip.paused);assert.equal(clip.src,undefined);
});
test('cancelling video decode immediately releases its source',async t=>{
  const clip=new Clip();clip.load=()=>{};
  globalForTest(t,'document',{createElement:()=>clip});
  const abort=new AbortController();
  const done=sampleClip(new Blob(['test']),()=>assert.fail(),abort.signal);
  abort.abort();await assert.rejects(done,{name:'AbortError'});
  assert.ok(clip.paused);assert.equal(clip.src,undefined);
});

// These DOM doubles isolate track lifetimes from the browser / hardware.
// tests/browser-flows.mjs covers the real DOM, canvas decoding and photo persistence.
class Surface extends EventTarget {
  constructor(){super();this.innerHTML='';}
  querySelector(sel){return this.children?.[sel]??null;}
  querySelectorAll(){return [];}
}
function scene(t,request,options={}){
  let close; t.after(()=>close?.());
  const document=new Surface(),window=new Surface();
  window.isSecureContext=true;document.hidden=false;
  globalForTest(t,'document',document);globalForTest(t,'window',window);
  globalForTest(t,'navigator',{mediaDevices:{getUserMedia:request}});
  const root=new Surface(),body=new Surface(),video=new Surface(),picker=new Surface(),native=new Surface();
  const status=new Surface(),control=new Surface();video.play=()=>Promise.resolve();
  picker.files=[];native.files=[];picker.click=native.click=()=>{};
  body.children={video,'[data-msg]':status,'[data-c="capture"],[data-c="scan"]':control,'[data-c="scan"]':control};
  control.dataset={};
  root.children={'.shoot-body':body,'#native-cam':native,'#image-pick':picker};
  close=mountCamera(root,{onBack(){},onPick(){},onAlbum(){},...options});
  const click=(name,dataset={})=>{
    const e=new Event('click');
    Object.defineProperty(e,'target',{value:{closest:()=>({dataset:{c:name,...dataset}})}});
    root.dispatchEvent(e);
  };
  return {close,body,video,picker,document,window,click};
}
function media(){const track={readyState:'live',stopped:0,stop(){this.stopped++;}};return {track,getVideoTracks:()=>[track],getTracks:()=>[track]};}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('denied media permissions provide both system capture and retry',async t=>{
  const s=scene(t,()=>Promise.reject(new DOMException('denied','NotAllowedError')));
  s.click('open');await tick();
  assert.match(s.body.innerHTML,/data-c="native"/);
  assert.match(s.body.innerHTML,/重试实时相机/);
  assert.match(s.body.innerHTML,/data-c="pick"/);
});
test('a permission grant that arrives after leaving stops all tracks immediately',async t=>{
  let grant;const s=scene(t,()=>new Promise(r=>{grant=r;}));
  s.click('open');assert.match(s.body.innerHTML,/正在打开相机/);
  s.close();const late=media();grant(late);await tick();
  assert.equal(late.track.stopped,1);
});
test('backgrounding a pending request lets the foreground request win',async t=>{
  const grants=[];const s=scene(t,()=>new Promise(r=>grants.push(r)));
  s.click('open');s.document.hidden=true;s.document.dispatchEvent(new Event('visibilitychange'));
  s.document.hidden=false;s.click('open');assert.equal(grants.length,2);
  const old=media(),fresh=media();grants[1](fresh);await tick();
  grants[0](old);await tick();
  assert.equal(old.track.stopped,1);assert.equal(fresh.track.stopped,0);
  assert.equal(s.video.srcObject,fresh);
  s.window.dispatchEvent(new Event('pagehide'));assert.equal(fresh.track.stopped,1);
});
test('returning from follow restores the same six-or-fewer scan suggestions',t=>{
  const c={id:7,order:7,score:12,title:'仍在的视角',src:'data:image/jpeg;base64,AA',ratio:1,cue:'保留构图'};
  let chosen,latest;const s=scene(t,()=>Promise.reject(),{initialResults:[c],onPick:data=>{chosen=data;},onResults:data=>{latest=data;}});
  assert.match(s.body.innerHTML,/仍在的视角/);
  s.click(undefined,{choice:'7'});assert.equal(chosen,c);
  assert.equal(latest,undefined,'opening an existing suggestion preserves saved results');
});

function configureSyntheticFrames(scene,pattern){
  const draws=[];
  scene.document.createElement=()=>({
    getContext:()=>({
      drawImage(...args){draws.push(args);},
      getImageData(){
        const pixels=new Uint8ClampedArray(64*48*4);
        for(let y=0;y<48;y++)for(let x=0;x<64;x++){
          const c=pattern(x,y);pixels.set([c,c,c,255],4*(y*64+x));
        }
        return {data:pixels};
      }
    }),
    toDataURL:()=>'data:image/jpeg;base64,/9g=',
    toBlob:fn=>queueMicrotask(()=>fn(new Blob(['encoded frame'],{type:'image/jpeg'}))),
  });
  scene.video.videoWidth=1920;scene.video.videoHeight=1080;scene.video.readyState=3;
  return draws;
}
test('a simulated live scan samples the visible 4:3 region of a widescreen camera',async t=>{
  const stream=media();let latest;
  const s=scene(t,()=>Promise.resolve(stream),{onResults:items=>{latest=items;}});
  const draws=configureSyntheticFrames(s,(x,y)=>x>21&&x<28&&y<30?250:70);
  s.click('open');await tick();s.click('scan');s.click('finish');
  const sensorDraw=draws.find(args=>args[0]===s.video);
  assert.deepEqual(sensorDraw.slice(1,5),[240,0,1440,1080]);
  assert.equal(latest.length,1);assert.match(s.body.innerHTML,/视角 1/);
  assert.equal(stream.track.stopped,1);
});
test('an empty live scan keeps the camera ready for a second try',async t=>{
  const stream=media();let lit=false,latest;
  const s=scene(t,()=>Promise.resolve(stream),{onResults:items=>{latest=items;}});
  configureSyntheticFrames(s,(x,y)=>lit&&(x<32||y<26)?170:2);
  s.click('open');await tick();s.click('scan');s.click('finish');
  assert.match(s.body.innerHTML,/轮廓太少/);assert.equal(stream.track.stopped,0);
  lit=true;await tick();s.click('scan');s.click('finish');
  assert.equal(latest.length,1);assert.equal(stream.track.stopped,1);
});
test('storage quota failure leaves the shot in review with retry and direct export',async t=>{
  globalForTest(t,'indexedDB',{open(){
    const req={result:{transaction(){
      const tx={error:new DOMException('test','QuotaExceededError'),objectStore:()=>({put(){return {};}})};
      queueMicrotask(()=>tx.onabort());return tx;
    }}};
    queueMicrotask(()=>req.onsuccess());return req;
  }});
  const stream=media();
  const s=scene(t,()=>Promise.resolve(stream),{reference:{ratio:1,id:'a',src:'/ref.jpg',title:'中心',cue:'对齐'}}); 
  const draws=configureSyntheticFrames(s,()=>125);
  s.click('open');await tick();s.click('capture');await tick();
  assert.match(s.body.innerHTML,/成片预览/);assert.equal(stream.track.stopped,1);
  assert.equal(draws[0][0],s.video);
  s.click('save');await tick();
  assert.match(s.body.children['[data-msg]'].innerHTML,/下载 JPEG/);
  assert.match(s.body.innerHTML,/成片预览/);
});
test('browser forward restores the last preview and releases the reopened live camera',async t=>{
  const streams=[];let reviewHistory,backRequests=0;
  const s=scene(t,()=>{const stream=media();streams.push(stream);return Promise.resolve(stream);},{
    reference:{ratio:1,src:'/reference.jpg',title:'参考',cue:'对齐'},
    onReview:history=>{reviewHistory=history;return ()=>{backRequests++;return true;};},
  });
  configureSyntheticFrames(s,()=>90);
  s.click('open');await tick();s.click('capture');await tick();
  const preview=s.body.innerHTML.match(/data-preview="photo" src="([^"]+)"/)?.[1];
  assert.ok(preview);
  s.click('back');assert.equal(backRequests,1);
  assert.equal(reviewHistory.leave(),true);await tick();
  assert.equal(streams.length,2);assert.equal(streams[1].track.stopped,0);
  assert.equal(reviewHistory.enter(),true);
  assert.equal(streams[1].track.stopped,1);
  assert.ok(s.body.innerHTML.includes('data-preview="photo" src="'+preview+'"'));
});
