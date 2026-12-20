// Only data travels in a gallery update. Paths are derived locally from digests.
export const categories=['街巷','花草','水岸','夜景','人像','室内','餐桌','建筑','山林'];
export const guides=['leading','thirds','center','frame','space'];
export const vectorLength=768;
export const stride=vectorLength*2+47*4;
const encoder=new TextDecoder('utf-8',{fatal:true});
const digestPattern=/^[a-f0-9]{64}$/;
const fail=()=>{throw Error('图库数据未通过校验');};
function check(ok){if(!ok)fail();}
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const label=(s,max=160)=>typeof s==='string'&&s.trim().length&&s.length<=max&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s);
export async function sha256(bytes){
 const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
 return Array.from(hash,v=>v.toString(16).padStart(2,'0')).join('');
}

// WebCrypto is unavailable on plain LAN previews. In that case let the
// browser's native subresource integrity verifier check the same bytes.
export async function matchesDigest(bytes,expected){
 if(globalThis.crypto?.subtle)return await sha256(bytes)===expected;
 const digest=btoa(String.fromCharCode(...expected.match(/../g).map(hex=>parseInt(hex,16))));
 const url=URL.createObjectURL(new Blob([bytes]));
 try{
   const response=await fetch(url,{integrity:'sha256-'+digest});
   return response.ok;
 }catch{return false;}
 finally{URL.revokeObjectURL(url);}
}

export function checkManifest(input,model,previous=null){
 check(input?.format===1&&input.model===model&&digestPattern.test(model));
 const {revision,count,batches}=input;
 check(integer(revision,1,Number.MAX_SAFE_INTEGER)&&integer(count,0,12000));
 check(Array.isArray(batches)&&batches.length<=320);
 const ids=new Set();
 let records=0,total=0;
 const list=batches.map(({sha,size,count})=>{
   check(typeof sha==='string'&&digestPattern.test(sha)&&!ids.has(sha));
   check(integer(count,1,96)&&integer(size,8+stride*count,768*1024));
   ids.add(sha);records+=count;total+=size;
   return {sha,size,count};
 });
 check(records===count&&total<=48*1024*1024);
 const result={format:1,revision,model,count,batches:list};
 if(previous){
   check(revision>=previous.revision);
   if(revision===previous.revision)check(JSON.stringify(list)===JSON.stringify(previous.batches));
 }
 return result;
}

export function credits(data){
 const {author,source,originalTitle,license,licenseUrl}=data;
 check(label(author,180)&&label(originalTitle,300)&&label(source,1600));
 check(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:[^\s<>]+$/u.test(source));
 check(label(license,30)&&label(licenseUrl,120));
 const cc=license.match(/^CC (BY|BY-SA) ([234]\.0)$/);
 const base='https://creativecommons.org/';
 const link=license==='CC0'?'publicdomain/zero/1.0':cc?'licenses/'+cc[1].toLowerCase()+'/'+cc[2]:fail();
 check([base+link,base+link+'/',base+link+'/deed.en'].includes(licenseUrl));
 return {author,source,originalTitle,license,licenseUrl};
}
export function metadata(data){
 const {id,width,height,hash,thumbHash,size,thumbSize,category,guide,title,clue,cue,alt,settings,topic,weight}=data;
 const subject=data.subject??category;
 check(label(subject,14));
 check(label(id,18)&&/^wc-[1-9][0-9]{0,12}$/.test(id)&&label(topic,32)&&/^[a-z][a-z0-9-]+$/.test(topic));
 check(category&&categories.includes(category)&&guides.includes(guide)&&integer(weight,0,100));
 check(integer(width,480,2400)&&integer(height,360,2400)&&width/height>=.5&&width/height<=2.1);
 check(integer(size,8000,1600000)&&integer(thumbSize,500,150000));
 check(label(hash,64)&&digestPattern.test(hash)&&label(thumbHash,64)&&digestPattern.test(thumbHash)&&hash!==thumbHash);
 check(label(title,40)&&label(clue,56)&&label(alt,180)&&label(cue,300));
 const {lens,exposure,approach}=settings||{};
 check(label(lens)&&label(exposure)&&label(approach));
 return {id,width,height,hash,thumbHash,size,thumbSize,category,guide,title,clue,cue,alt,settings:{lens,exposure,approach},
   topic,subject,weight,...credits(data)};
}

export function unpack(bytes,count){
 check(bytes instanceof ArrayBuffer&&integer(count,1,96)&&bytes.byteLength>=8+stride*count);
 const view=new DataView(bytes);
 check(view.getUint32(0)===0x46434731);
 const size=view.getUint32(4,true),start=8+Math.ceil(size/4)*4;
 check(start+count*stride===bytes.byteLength&&size<=count*6100);
 const info=JSON.parse(encoder.decode(new Uint8Array(bytes,8,size)));
 check(Array.isArray(info)&&info.length===count);
 return info.map((entry,i)=>{
   const item=metadata(entry);
   const offset=start+i*stride;
   const vector=new Int16Array(bytes,offset,vectorLength);
   const norm=Math.hypot(...vector);
   check(norm>=5050&&norm<5200);
   const values=new Float32Array(bytes,offset+vectorLength*2,47);
   check(values.every(x=>Number.isFinite(x)&&Math.abs(x)<=6));
   const tones=values.subarray(32);
   check(tones.every(x=>x>=0&&x<=1)&&Math.abs(tones.reduce((s,n)=>s+n,0)-1)<.002);
   const layout={light:values.subarray(0,16),edges:values.subarray(16,32),tones};
   return {...item,vector,layout,remote:true,ratio:item.width/item.height,
     preferredWindow:item.category==='夜景'?'sunset':undefined};
 });
}

// Limit simultaneous downloads; a failed batch never publishes a partial edition.
export async function assemble(manifest,previous,download,parts=new Map()){
 const rows=new Array(manifest.batches.length);
 let next=0,failed=false;
 async function load(){
   while(next<manifest.batches.length&&!failed){
     const i=next++,batch=manifest.batches[i];
     try{
       const bytes=previous.get(batch.sha)??await download(batch);
       check(bytes.byteLength===batch.size&&await matchesDigest(bytes,batch.sha));
       rows[i]=unpack(bytes,batch.count);
       parts.set(batch.sha,bytes);
     }catch(error){failed=true;throw error;}
   }
 }
 await Promise.all([load(),load(),load()]);
 const flat=rows.flat(),unique=key=>new Set(flat.map(r=>r[key])).size===manifest.count;
 check(flat.length===manifest.count&&unique('id')&&unique('hash')&&unique('source'));
 check(new Set(flat.map(r=>r.title.trim())).size===manifest.count);
 return {manifest,parts,rows:flat};
}
