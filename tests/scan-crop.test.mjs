import test from 'node:test';
import assert from 'node:assert/strict';
import {frameRect,positionForCrop,cropTitle,encodeScanPhoto} from '../dist/imaging.js';

test('a suggested crop from the analysis preview reopens at the same position on the editing source',()=>{
  for(const [width,height] of [[4032,3024],[1792,2837],[3200,1080]]){
    const scale=1280/Math.max(width,height);
    const smallW=Math.round(width*scale),smallH=Math.round(height*scale);
    for(const ratio of [.8,1,1.5])for(const pan of [.1,.5,.9]){
      const crop=frameRect(smallW,smallH,ratio,1/.86,pan,1-pan);
      const box=crop.map((n,i)=>n/(i%2?smallH:smallW));
      const pos=positionForCrop(width,height,ratio,box);
      const restored=frameRect(width,height,ratio,pos.zoom,pos.x,pos.y);
      for(const [i,n] of restored.entries()){
        const expected=box[i]*(i%2?height:width);
        assert.ok(Math.abs(n-expected)<2.5,`crop edge ${i}: ${n} vs ${expected}`);
      }
    }
  }
  assert.deepEqual(positionForCrop(1000,600,.8,null),{x:.5,y:.5,zoom:1});
});

test('photo directions describe the selected area, including off-center crops',()=>{
  assert.equal(cropTitle([.05,.2,.3,.6],.8),'取左侧的竖幅');
  assert.equal(cropTitle([.5,.48,.45,.48],1),'取右下方的方幅');
  assert.equal(cropTitle([.08,.05,.84,.5],1.5),'取上方的横幅');
  assert.equal(cropTitle([.1,.1,.8,.8],1),'从中间取方幅');
});

test('an eligible original is retained without JPEG recompression',async()=>{
  const input=new Blob([Uint8Array.of(255,216,255,217)],{type:'image/jpeg'});
  const stored=await encodeScanPhoto({naturalWidth:3000,naturalHeight:2011},input);
  assert.equal(stored.type,'image/jpeg');
  assert.deepEqual(new Uint8Array(structuredClone(stored).bytes),new Uint8Array(await input.arrayBuffer()));
});

test('large sources shrink to the byte budget and release each intermediate canvas',async t=>{
  const encodedSizes=[],surfaces=[];
  const descriptor=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{createElement(){
    const surface={
      getContext:()=>({drawImage(){}}),
      toBlob(done){
        encodedSizes.push([this.width,this.height]);
        const size=encodedSizes.length===1?4*1024*1024:1800000;
        done(new Blob([new Uint8Array(size)],{type:'image/jpeg'}));
      }
    };
    surfaces.push(surface);return surface;
  }}});
  t.after(()=>{if(descriptor)Object.defineProperty(globalThis,'document',descriptor);else delete globalThis.document;});
  const stored=await encodeScanPhoto({naturalWidth:8100,naturalHeight:5400},new Blob(['mock'],{type:'image/heic'}));
  assert.equal(encodedSizes[0][0],4096);
  assert.ok(encodedSizes[1][0]<4096 && encodedSizes[1][0]>2400);
  assert.equal(stored.bytes.byteLength,1800000);
  assert.ok(surfaces.every(canvas=>canvas.width===1&&canvas.height===1));
});
