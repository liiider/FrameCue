import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {references} from '../dist/references.js';
import {gallery} from '../dist/gallery.js';
import {settingsFor} from '../dist/field-tips.js';
import {rankReferences,layoutSignature} from '../dist/layout-match.js';
import {readModel,embed,side,dimensions} from '../dist/scene-model.js';
import {kernel} from '../dist/scene-simd.js';

const asset=path=>readFile(new URL('../dist/'+path,import.meta.url));
const hash=data=>createHash('sha256').update(data).digest('hex');

test('evaluation sets have distinct credited images and use only known labels',{skip:gallery.length?false:'Requires the local photo and evaluation packs'},async()=>{
 const samples=new URL('reference-scenes/',import.meta.url);
 const sources=new Set(references.map(r=>r.source)),digests=new Set();
 const ids=new Set(references.map(r=>r.id));
 for(const name of ['credits','holdout','field','acceptance']){
   const items=JSON.parse(await readFile(new URL(name+'.json',samples)));
   for(const item of items){
     assert.match(item.file,/^[a-z]+\d+\.jpg$/);
     assert.ok(item.name&&item.author&&item.license&&item.licenseUrl.startsWith('https://'),item.file);
     assert.ok(!sources.has(item.source),item.file);
     sources.add(item.source);
     const digest=hash(await readFile(new URL(item.file,samples)));
     assert.ok(!digests.has(digest),item.file);
     digests.add(digest);
     assert.ok(item.expected.every(id=>ids.has(id)),item.file);
   }
 }
});

test('offline references have unique photos, usable instructions, correct rights and fresh signatures',async()=>{
 const index=JSON.parse(await asset('scene-index.json'));
 assert.equal(index.model,hash(await asset('model/mobile.bin')));
 assert.deepEqual(Object.keys(index.photos).sort(),references.map(r=>r.id).sort());
 const seen=new Set(),categories=new Map();
 for(const r of references){
   assert.match(r.id,/^[a-z][a-z0-9-]+$/);
   assert.match(r.src,/^\/media\/[a-z0-9-]+\.jpg$/);
   assert.match(r.source,/^https:\/\//);
   assert.match(r.licenseUrl,/^https:\/\//);
   for(const key of ['author','title','cue','clue','alt','license'])assert.ok(r[key]?.trim(),r.id+' '+key);
   for(const key of ['lens','exposure','approach'])assert.ok(settingsFor(r.id)?.[key]?.trim(),r.id+' '+key);
   assert.ok(['thirds','center','space','frame','leading'].includes(r.guide));
   const item=index.photos[r.id],digest=hash(await asset(r.src.slice(1)));
   assert.equal(item.hash,digest,r.id);
   assert.ok(Math.abs(item.width/item.height-r.ratio)<.002,r.id);
   assert.ok(!seen.has(digest),r.id);seen.add(digest);
   assert.equal(item.vector.length,dimensions);
   categories.set(r.category,(categories.get(r.category)||0)+1);
 }
 if(gallery.length){
   assert.ok(categories.size>=7);
   assert.ok(Math.min(...categories.values())>=3);
 }else assert.equal(seen.size,6);
});

const plain=layoutSignature(new Uint8Array(64*64*4).fill(128),64,64);
const ref=(id,vector,layout=plain)=>({id,vector,layout,ratio:1,guide:'center'});
const query={layout:plain,vector:[1,0],ratio:1,guide:'center'};
test('an unrelated scene does not win even with perfect crop geometry',()=>{
 assert.deepEqual(rankReferences(query,[ref('unrelated',[0,1])]),[]);
 assert.deepEqual(rankReferences(query,[ref('invalid',[NaN,1]),ref('empty',[0,0])]),[]);
});
test('scene evidence outranks accidental geometry, including personal references',()=>{
 const other={...plain,light:Array(16).fill(1)};
 const imported={...ref('my-reference',[1,0],other),kind:'ref'};
 const hits=rankReferences(query,[ref('unrelated',[0,1]),imported,ref('similar',[.75,.66])]);
 assert.equal(hits[0].ref.id,imported.id);
 assert.ok(!hits.some(hit=>hit.ref.id==='unrelated'));
});
test('same scene uses crop layout for ranking, duplicates and weak extra matches are excluded',()=>{
 const other={...plain,light:Array(16).fill(1)};
 const hits=rankReferences(query,[ref('second',[1,0],other),ref('first',[1,0]),ref('first',[1,0]),ref('weak',[.18,.98])]);
 assert.deepEqual(hits.map(h=>h.ref.id),['first','second']);
});
test('model validates its input and generates distinct, finite CPU embeddings',async()=>{
 const bytes=await asset('model/mobile.bin');
 assert.throws(()=>readModel(bytes.slice(0,40)));
 const model=readModel(bytes);
 assert.throws(()=>embed(model,new Uint8Array(8)));
 const pixels=Uint8Array.from({length:side*side*4},(_,i)=>i%251);
 const a=embed(model,pixels);
 assert.equal(a.length,dimensions);
 assert.ok(a.every(Number.isFinite));
 assert.notDeepEqual(a,embed(model,pixels.fill(112)));
});
test('accelerated and portable model paths give equivalent descriptors',async()=>{
 assert.equal(WebAssembly.validate(kernel),true);
 const model=readModel(await asset('model/mobile.bin'));
 const rgba=Uint8Array.from({length:side*side*4},(_,i)=>(i*31+Math.floor(i/97))%256);
 const fast=embed(model,rgba),portable=embed(model,rgba,false);
 assert.equal(fast.length,768);
 assert.ok(fast.every((v,i)=>Math.abs(v-portable[i])<=1));
});
