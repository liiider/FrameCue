import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {references} from '../dist/references.js';
import {settingsFor} from '../dist/field-tips.js';
import {checkManifest,unpack,assemble,sha256} from '../dist/gallery-codec.js';
import {packBatch} from '../tools/gallery-pack.mjs';
import {makeRanking,rankPrepared,rankReferences,galleryMean} from '../dist/layout-match.js';
import {chooseEvictions} from '../dist/gallery-db.js';

const index=JSON.parse(await readFile(new URL('../dist/scene-index.json',import.meta.url)));
const entries=references.map(r=>({...r,...index.photos[r.id]}));
const row=(i=4)=>{
 const ref=entries[i],{width,height,hash,layout,vector,category,guide,title,clue,cue,author,alt}=ref;
 return {id:'wc-'+(300000+i),width,height,hash,thumbHash:'1'.repeat(64),size:280130,thumbSize:20804,
   layout,vector,category,guide,title,clue,cue,author,alt,settings:settingsFor(ref.id),topic:'street',weight:64,
   source:'https://commons.wikimedia.org/wiki/File:Fixture-'+i+'.jpg',originalTitle:'Fixture '+i,
   license:'CC0',licenseUrl:'https://creativecommons.org/publicdomain/zero/1.0/'};
};
const bytes=packBatch([row()]);
const chunk={sha:await sha256(bytes),size:bytes.byteLength,count:1};
const current={format:1,revision:10,model:index.model,count:1,batches:[chunk]};

test('catalog accepts only compatible monotonic manifests with bounded immutable shards',()=>{
 assert.equal(checkManifest(current,index.model).count,1);
 for(const invalid of [{format:2},{model:'0'.repeat(64)},{count:30},{revision:0},{batches:[{...chunk,sha:'../../file'}]},
  {batches:[chunk,chunk],count:2},{count:1,batches:[{...chunk,size:25e6}]}]){
   assert.throws(()=>checkManifest({...current,...invalid},index.model));
 }
 assert.throws(()=>checkManifest({...current,revision:9},index.model,current));
 assert.throws(()=>checkManifest({...current,batches:[{...chunk,sha:'f'.repeat(64)}]},index.model,current));
 assert.doesNotThrow(()=>checkManifest(current,index.model,current));
});
test('catalog round trip preserves all 768 signed values and only exposes vetted fields',()=>{
 const [record]=unpack(bytes,1);
 assert.equal(record.id,row().id);
 assert.equal(record.ratio,row().width/row().height);
 assert.deepEqual(Array.from(record.vector),row().vector);
 assert.equal(record.settings.lens,row().settings.lens);
 assert.equal(record.remote,true);
 assert.throws(()=>unpack(bytes.slice(1),1));
 assert.throws(()=>unpack(bytes.slice(0,-8),1));
 assert.throws(()=>unpack(bytes,2));
});
test('refuses broken provenance, path injection, non-photo data and unbounded gallery rows',()=>{
 for(const change of [{id:'../foo'},{title:' '},{source:'https://example.test/file.jpg'},{licenseUrl:'javascript:alert(1)'},
  {license:'CC BY-NC 4.0'},{hash:'oops'},{thumbSize:-1},{guide:'*'},{category:'其他'},{width:15000},{height:1},
  {alt:'x'.repeat(600)},{vector:[0]},{vector:Array(768).fill(0)},{vector:Array(768).fill(66000)},
  {settings:{lens:'unknown'}},{layout:{...row().layout,tones:Array(15).fill(NaN)}}]){
   assert.throws(()=>unpack(packBatch([{...row(),...change}]),1),Object.keys(change).join());
 }
});
test('update reuses identical shards and will not activate tampering, partial versions or duplicates',async()=>{
 const v1=await assemble(current,new Map(),async()=>bytes);
 assert.equal(v1.rows.length,1);
 const extra=packBatch([{...row(0),thumbHash:'3'.repeat(64)}]);
 const part={sha:await sha256(extra),size:extra.byteLength,count:1};
 const v2={...current,count:2,revision:11,batches:[chunk,part]};
 let calls=0;
 const loaded=await assemble(v2,v1.parts,async p=>{calls++;assert.equal(p.sha,part.sha);return extra;});
 assert.equal(calls,1);
 assert.deepEqual(loaded.rows.map(r=>r.id),[row().id,row(0).id]);
 const broken=extra.slice(0);new Uint8Array(broken)[broken.byteLength-1]^=1;
 await assert.rejects(assemble(v2,v1.parts,async()=>broken));
 await assert.rejects(assemble(v2,v1.parts,async()=>{throw Error('offline');}));
 const dup=packBatch([{...row(),title:'重复素材'}]);
 await assert.rejects(assemble({...v2,batches:[chunk,{...part,sha:await sha256(dup),size:dup.byteLength}]},v1.parts,async()=>dup));
 const twin=packBatch([{...row(0),title:row().title}]);
 const reusedTitle={...part,sha:await sha256(twin),size:twin.byteLength};
 await assert.rejects(assemble({...v2,batches:[chunk,reusedTitle]},v1.parts,async()=>twin),'repeated title across shards');
 assert.equal(v1.parts.size,1);
});
test('prepared ranking preserves the base retrieval scores',()=>{
 const mean=galleryMean(entries),cache=makeRanking(entries,mean);
 for(const input of entries){
   const normal=rankReferences(input,entries,mean),fast=rankPrepared(input,cache);
   assert.deepEqual(fast.map(h=>h.ref.id),normal.map(h=>h.ref.id));
   fast.forEach((hit,i)=>assert.ok(Math.abs(hit.score-normal[i].score)<1e-7));
 }
});
test('same-tab retry reuses only verified shards and never a damaged partial download',async()=>{
 const extra=packBatch([{...row(0),thumbHash:'3'.repeat(64)}]);
 const part={sha:await sha256(extra),size:extra.byteLength,count:1};
 const manifest={...current,count:2,revision:11,batches:[chunk,part]};
 const verified=new Map();
 const broken=extra.slice(0);new Uint8Array(broken)[11]^=1;
 await assert.rejects(assemble(manifest,new Map(),async batch=>{
   if(batch.sha===chunk.sha)return bytes;
   await new Promise(resolve=>setTimeout(resolve,30));
   return broken;
 },verified));
 assert.deepEqual([...verified.keys()],[chunk.sha]);
 const transferred=[];
 const next=await assemble(manifest,verified,async batch=>{transferred.push(batch.sha);return extra;});
 assert.deepEqual(transferred,[part.sha]);
 assert.equal(next.rows.length,2);
});
test('only evicts cold replaceable cache entries, keeping planned shots ahead of previews',()=>{
 const items=[{hash:'a',size:32,touched:200},{hash:'b',size:15,touched:50},{hash:'c',size:32,touched:10}];
 assert.deepEqual(chooseEvictions(items,64,new Set(['c'])),['b']);
 assert.deepEqual(chooseEvictions(items,79,new Set()),[]);
 assert.deepEqual(chooseEvictions(items,33,new Set(['c'])),['b','a']);
 assert.deepEqual(chooseEvictions(items,32,new Set()),['c','b']);
 assert.equal(chooseEvictions(items,31,new Set(['c'])),null,'do not discard any JPEG for an impossible write');
});
