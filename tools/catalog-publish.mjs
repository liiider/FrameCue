import {mkdir,readFile,readdir,writeFile,rename} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {assemble,checkManifest} from '../dist/gallery-codec.js';
import {references} from '../dist/references.js';
import {cosine,layoutDistance} from '../dist/layout-match.js';
import {readModel} from '../dist/scene-model.js';
import {examine,hash} from './gallery-photo.mjs';
import {packBatch} from './gallery-pack.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const catalog=join(root,'dist/catalog');
const mediaPath=(dir,key)=>join(dir,'media',key+'.jpg');
const thumbnailPath=(dir,key)=>join(dir,'preview',key+'.jpg');
const batchPath=(dir,key)=>join(dir,'batches',key+'.bin');

async function immutable(file,bytes){
 try{await writeFile(file,bytes,{flag:'wx'});}
 catch(error){
   if(error.code!=='EEXIST'||!(await readFile(file)).equals(Buffer.from(bytes)))throw error;
 }
}
async function optional(file){
 try{return await readFile(file);}
 catch(error){if(error.code==='ENOENT')return null;throw error;}
}
// Bound open handles and JPEG buffers while preserving the editorial order.
async function mapFiles(items,processFile){
 const result=[];
 for(let i=0;i<items.length;i+=8)result.push(...await Promise.all(items.slice(i,i+8).map(processFile)));
 return result;
}

export async function readGallery(dir,model){
 const manifest=checkManifest(JSON.parse(await readFile(join(dir,'current.json'),'utf8')),model);
 return assemble(manifest,new Map(),async batch=>{
   const data=await readFile(batchPath(dir,batch.sha));
   return data.buffer.slice(data.byteOffset,data.byteOffset+data.length);
 });
}

// A review record binds the editorial decision to a specific file. A changed
// upstream JPEG always needs a new review, even if the Commons page is the same.
function reviewed(item,features){
 if(item.review!=='approved'||item.hash!==features.hash||item.width!==features.width||item.height!==features.height)
   throw Error('Unapproved or changed original: '+item.id);
 if(!/^wc-[1-9]\d{0,12}$/.test(item.id)||!item.subject||!item.topic||!item.clue||!item.settings?.approach)
   throw Error('Missing editorial fields: '+item.id);
 const {thumbHash,size,thumbSize,layout,vector}=features;
 return {...item,thumbHash,size,thumbSize,layout,vector};
}
export function technicalGate(id,features){
 const q=features.quality;
 if(!q||![q.contrast,q.bright,q.dark,q.detail].every(Number.isFinite)||
   q.contrast<12||q.bright<0||q.bright>.67||q.dark<0||q.dark>.76||q.detail<2.8)
   throw Error('Technical review required: '+id);
}
export function reviewGate(item,{features}){
 technicalGate(item.id,features);
 return reviewed(item,features);
}

// Catch re-encodes, adjacent shots and near-identical crops even when the
// filename, attribution or JPEG checksum differs. Keep the starter set fixed.
export function similarityCheck(archive){
 const signature=ref=>{
   const whole=Float64Array.from(ref.vector.slice(0,384)),norm=Math.hypot(...whole);
   if(whole.length!==384||!Number.isFinite(norm)||norm<=0)throw Error('Invalid subject descriptor '+ref.id);
   for(let i=0;i<whole.length;i++)whole[i]/=norm;
   return {ref,whole};
 };
 const seen=archive.map(signature);
 return (row,remember=false)=>{
   const current=signature(row);
   const matches=[];
   for(const old of seen){
     let dot=0;
     for(let j=0;j<384;j++)dot+=old.whole[j]*current.whole[j];
     if(dot<.88)continue;
     if(dot>.96||cosine(row.vector,old.ref.vector)>.895||layoutDistance(row.layout,old.ref.layout)<.45)
       matches.push(old.ref);
   }
   if(remember&&!matches.length)seen.push(current);
   return matches;
 };
}

export function checkDistinct(rows,starter=[]){
 const nearby=similarityCheck(starter);
 for(const row of rows){
   const [match]=nearby(row,true);
   if(match)throw Error('Near-duplicate: '+row.id+' and '+match.id);
 }
}

export async function publish({directory=catalog,revision,batches,model,exclusions=new Set(),starter=[]}){
 for(const name of ['media','preview','batches','editions'])await mkdir(join(directory,name),{recursive:true});
 const current=join(directory,'current.json');
 const prior=await optional(current);
 const previous=prior?checkManifest(JSON.parse(prior),model):null;
 const parts=new Map(),manifest={format:1,revision,model,count:0,batches:[]};
 const hashes=new Set(),titles=new Set(references.map(ref=>ref.title));
 for(const rows of batches){
   for(const row of rows){
     if(exclusions.has(row.source)||exclusions.has(row.hash)||hashes.has(row.hash))throw Error('Duplicate or evaluation photo '+row.id);
     if(titles.has(row.title.trim()))throw Error('Duplicate title: '+row.id);
     titles.add(row.title.trim());
     hashes.add(row.hash);
   }
   const bytes=packBatch(rows),sha=hash(new Uint8Array(bytes));
   manifest.batches.push({sha,size:bytes.byteLength,count:rows.length});
   manifest.count+=rows.length;
   parts.set(sha,bytes);
 }
 checkManifest(manifest,model,previous);
 const edition=await assemble(manifest,parts,()=>{throw Error('Missing shard');});
 checkDistinct(edition.rows,starter);
 await mapFiles(edition.rows,async({hash:key,thumbHash,size,thumbSize})=>{
   const data=await readFile(mediaPath(directory,key)),thumb=await readFile(thumbnailPath(directory,thumbHash));
   if(data.length!==size||thumb.length!==thumbSize||key!==hash(data)||thumbHash!==hash(thumb))throw Error('Incomplete media: '+key);
 });
 for(const [key,bytes] of parts)await immutable(batchPath(directory,key),new Uint8Array(bytes));
 const json=JSON.stringify(manifest,null,2)+'\n';
 await immutable(join(directory,'editions',revision+'.json'),json);
 if(prior?.toString()!==json){
   const staging=join(directory,'.pending-'+randomUUID());
   await immutable(staging,json);
   await rename(staging,current);
 }
 return manifest;
}

export async function reservedPhotos(photos){
 const exclusions=new Set([...references.map(r=>r.source),...Object.values(photos).map(x=>x.hash)]);
 const tests=join(root,'tests/reference-scenes');
 for(const name of ['credits','holdout','field','acceptance','daily']){
   for(const row of JSON.parse(await readFile(join(tests,name+'.json')))){
     if(!/^[a-z0-9-]+\.jpg$/i.test(row.file))throw Error('Unexpected fixture path');
     exclusions.add(row.source);exclusions.add(hash(await readFile(join(tests,row.file))));
   }
 }
 return exclusions;
}

async function build(){
 const revision=Number(process.argv[2]);
 if(!Number.isSafeInteger(revision)||revision<1)throw Error('Specify a positive gallery revision');
 const reviewDir=join(root,'gallery/review');
 const input=resolve(root,process.argv[3]||'gallery/incoming');
 const modelBytes=await readFile(join(root,'dist/model/mobile.bin'));
 const model=hash(modelBytes),net=readModel(modelBytes);
 const {photos}=JSON.parse(await readFile(join(root,'dist/scene-index.json')));
 const exclusions=await reservedPhotos(photos);
 for(const dir of ['media','preview'])await mkdir(join(catalog,dir),{recursive:true});
 // A published original with the same digest already passed technical review.
 // Its provenance and photo bytes are checked again before activation.
 const savedRows=await optional(join(catalog,'current.json'))?(await readGallery(catalog,model)).rows:[];
 const published=new Map(savedRows.map(row=>[row.id,row]));
 const batches=[];
 for(const filename of (await readdir(reviewDir)).filter(x=>/^[a-z0-9-]+\.jsonl$/.test(x)).sort()){
   const records=(await readFile(join(reviewDir,filename),'utf8')).trim().split(/\r?\n/).filter(Boolean);
   const rows=await mapFiles(records,async line=>{
     const item=JSON.parse(line);
     if(!/^wc-[1-9]\d{0,12}$/.test(item.id)||!/^[a-f0-9]{64}$/.test(item.hash))throw Error('Invalid reviewed id');
     const prior=published.get(item.id);
     if(prior?.hash===item.hash)return reviewed(item,prior);
     const id=item.id.slice(3);
     const bytes=await optional(mediaPath(catalog,item.hash))||await readFile(join(input,'jpeg',id+'.jpg'));
     if(hash(bytes)!==item.hash)throw Error('Original does not match review: '+id);
     // Never accept an embedding, thumbnail or quality claim from the submission.
     const measured=examine(net,bytes);
     const data=reviewGate(item,measured);
     await immutable(mediaPath(catalog,item.hash),bytes);
     await immutable(thumbnailPath(catalog,data.thumbHash),measured.preview);
     return data;
   });
   for(let i=0;i<rows.length;i+=72)batches.push(rows.slice(i,i+72));
 }
 const starter=Object.entries(photos).map(([id,photo])=>({id,...photo}));
 const edition=await publish({revision,batches,model,exclusions,starter});
 console.log('Ready',revision,edition.count,'online references in',edition.batches.length,'shards.');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await build();
