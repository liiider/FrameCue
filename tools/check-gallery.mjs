import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {references} from '../dist/references.js';
import {metadata} from '../dist/gallery-codec.js';
import {readModel} from '../dist/scene-model.js';
import {checkDistinct,readGallery,reservedPhotos,reviewGate} from './catalog-publish.mjs';
import {examine,hash} from './gallery-photo.mjs';
import {packBatch} from './gallery-pack.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const catalog=join(root,'dist/catalog'),reviews=join(root,'gallery/review');
const {photos,model}=JSON.parse(await readFile(join(root,'dist/scene-index.json')));
const modelBytes=await readFile(join(root,'dist/model/mobile.bin'));
assert.equal(model,hash(modelBytes),'Rebuild the starter index');
const {manifest,rows}=await readGallery(catalog,model);
const deep=process.argv.includes('--deep');
const net=deep?readModel(modelBytes):null;
const part=process.argv.find(x=>x.startsWith('--part='))?.slice(7)||'1/1';
const [i,n]=part.split('/').map(Number);
assert.ok(/^\d+\/\d+$/.test(part)&&Number.isSafeInteger(n)&&i>=1&&i<=n&&n<=16);
assert.ok(deep||part==='1/1','Regular checks must include all photos');
const reserved=await reservedPhotos(photos);
const starter=references.map(r=>({...r,...photos[r.id]}));
const expected=new Map(),titles=new Set(starter.map(x=>x.title));
let publishedBytes=0,previewBytes=0;
for(const file of (await readdir(reviews)).filter(x=>/^[a-z0-9-]+\.jsonl$/.test(x)).sort()){
 const lines=(await readFile(join(reviews,file),'utf8')).trim().split(/\r?\n/).filter(Boolean);
 for(const line of lines){
   const entry=JSON.parse(line);
   assert.equal(entry.review,'approved',entry.id);
   assert.ok(!expected.has(entry.id)&&!titles.has(entry.title),'Repeated review or title '+entry.id);
   expected.set(entry.id,entry);titles.add(entry.title);
 }
}
assert.equal(rows.length,expected.size,'Reviews and active edition differ');
if(i===1)checkDistinct(rows,starter);
for(const ref of rows){
 const item=expected.get(ref.id);
 assert.ok(item?.subject&&item.topic,'Missing review for '+ref.id);
 assert.deepEqual(metadata({...item,thumbHash:ref.thumbHash,thumbSize:ref.thumbSize,size:ref.size}),metadata(ref),ref.id);
 assert.ok(!reserved.has(ref.source)&&!reserved.has(ref.hash),'Reserved original in gallery '+ref.id);
 publishedBytes+=ref.size;previewBytes+=ref.thumbSize;
}
async function verify(ref){
 const original=await readFile(join(catalog,'media',ref.hash+'.jpg'));
 const thumb=await readFile(join(catalog,'preview',ref.thumbHash+'.jpg'));
 assert.equal(hash(original),ref.hash);
 assert.equal(hash(thumb),ref.thumbHash);
 assert.equal(original.length,ref.size);assert.equal(thumb.length,ref.thumbSize);
 if(net){
   // Byte-for-byte comparison covers the full vector, layout, preview,
   // dimensions and the metadata that will be shown on the device.
   const measured=examine(net,original);
   const rebuilt=reviewGate(expected.get(ref.id),measured);
   assert.deepEqual(Buffer.from(packBatch([rebuilt])),Buffer.from(packBatch([ref])),ref.id);
 }
}
const target=rows.filter((_,k)=>k%n===i-1);
for(let k=0;k<target.length;k+=8){
 await Promise.all(target.slice(k,k+8).map(verify));
 if(deep&&k%160===0)console.log('Checked',Math.min(k+8,target.length),'of',target.length,part);
}
const all=[...starter,...rows];
function histogram(key){
 return Object.fromEntries([...new Set(all.map(x=>x[key]))].map(value=>[value,all.filter(x=>x[key]===value).length]));
}
console.log(JSON.stringify({revision:manifest.revision,starter:starter.length,remote:rows.length,total:all.length,
 subjects:new Set(all.map(r=>r.subject)).size,authors:new Set(all.map(r=>r.author)).size,categories:histogram('category'),
 guides:histogram('guide'),licenses:histogram('license'),batches:manifest.batches.length,
 indexBytes:manifest.batches.reduce((a,b)=>a+b.size,0),previewBytes,publishedBytes,deep,part,verified:target.length}));
