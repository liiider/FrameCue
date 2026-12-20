import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {publicPath} from './public-assets.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),dist=path.join(root,'dist');
// A clean checkout only contains the six original app samples. Never
// replace a local pack or silently build a partial version of one.
const galleryFile=path.join(dist,'gallery.js');
const indexFile=path.join(dist,'scene-index.json');
if(!existsSync(galleryFile)){
  if(existsSync(indexFile)||existsSync(path.join(dist,'catalog/current.json'))){
    throw Error('Local photo data found without dist/gallery.js. Restore the matching gallery file.');
  }
  await writeFile(galleryFile,'export const gallery = [];\n',{flag:'wx'});
}
const {references}=await import('../dist/references.js');
if(!existsSync(indexFile))await import('../tools/index-gallery.mjs');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.webmanifest':'application/manifest+json'};
// Only files required by the app belong in either release. Never sweep in
// debugging scripts, server bundles, local reports or hosting credentials.
const files=['model/mobile.bin','model/LICENSE.txt','model/NOTICE.txt','scene-index.json','index.html','manifest.webmanifest',
  'media/icon-180.png','media/icon-192.png','media/icon-512.png',...references.map(r=>r.src.slice(1)),
  ...['app','planner','field-home','field-theme','motion','viewfinder'].map(name=>name+'.css'),
  ...['app','camera','export-photo','field-tips','gallery','gallery-codec','gallery-db','gallery-view','imaging','layout-match','offline','photo-look','remote-gallery',
      'planner','references','scene-model','scene-results','scene-search','scene-simd','scene-worker',
      'store','ui','video'].map(name=>name+'.js')].sort();
if(new Set(files).size!==files.length)throw Error('Duplicate release asset');
for(const name of [...files,'sw.js'])if(!publicPath('/'+name))throw Error('Missing public asset route: '+name);
Object.assign(mime,{'.json':'application/json','.bin':'application/octet-stream','.txt':'text/plain; charset=utf-8'});
const index=JSON.parse(await readFile(indexFile,'utf8'));
if(Object.keys(index.photos).length!==references.length)throw Error('Rebuild gallery index with npm run index:gallery');
const checksum=bytes=>createHash('sha256').update(bytes).digest('hex');
if(index.model!==checksum(await readFile(path.join(dist,'model/mobile.bin'))))throw Error('Stale model index');
for(const ref of references){
  if(index.photos[ref.id]?.hash!==checksum(await readFile(path.join(dist,ref.src.slice(1))))){
    throw Error('Rebuild gallery index: '+ref.id);
  }
}
const packaging=process.argv.includes('--package');
const hash=createHash('sha256'),galleryHash=createHash('sha256'),assets={},integrity={};
for(const name of files){
 const bytes=await readFile(path.join(dist,name));
 integrity['/'+name]='sha256-'+createHash('sha256').update(bytes).digest('base64');
 hash.update(name).update(bytes);
 if(name.endsWith('.jpg'))galleryHash.update(name).update(bytes);
 if(!packaging)assets['/'+name]=[mime[path.extname(name)],bytes.toString('base64')];
}
const swTemplate=await readFile(path.join(root,'server','sw-template.js'),'utf8');
const key=hash.update(swTemplate).digest('hex').slice(0,12);
const sw=swTemplate.replace('__BUILD__',key).replace('__GALLERY__',galleryHash.digest('hex').slice(0,12))
  .replace('__MODEL__',index.model.slice(0,12))
  .replace('/*__INTEGRITY__*/{}',JSON.stringify(integrity))
  .replace('/*__URLS__*/[]',JSON.stringify(files.map(n=>'/'+n)));
await writeFile(path.join(dist,'sw.js'),sw);
if(packaging){
  const {packagePWA}=await import('./package.mjs');
  await packagePWA(root,files);
}else await writeEmbeddedWorker();
console.log('Built '+files.length+' assets · '+key);

// Backward-compatible build for hosts that only accept a single Worker.
async function writeEmbeddedWorker(){
assets['/sw.js']=[mime['.js'],Buffer.from(sw).toString('base64')];
const weather=await readFile(path.join(root,'server','weather.mjs'),'utf8')+'\n'+await readFile(path.join(root,'server','public-assets.mjs'),'utf8');
const limits=await readFile(path.join(root,'server','request-limit.mjs'),'utf8');
const worker=weather+'\n'+limits+'\nconst allow=createLimiter();\nconst assets='+JSON.stringify(assets)+';\n'+`export default {async fetch(req,env){
const url=new URL(req.url);
if(url.pathname.startsWith('/api/'))return allow(req.headers.get('CF-Connecting-IP')||'unknown')?handleWeather(req):limited();
if(req.method!=='GET'&&req.method!=='HEAD')return new Response(null,{status:405});
if(url.pathname.startsWith('/catalog/'))return boundAsset(req,env);
const asset=assets[url.pathname==='/'?'/index.html':url.pathname];if(!Array.isArray(asset))return new Response(null,{status:404});
return new Response(req.method==='HEAD'?null:Uint8Array.from(atob(asset[1]),v=>v.charCodeAt(0)),{headers:{'Content-Type':asset[0],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'}});
}};`;
await mkdir(path.join(dist,'server'),{recursive:true});
await writeFile(path.join(dist,'server','index.js'),worker);
const hostingConfig=path.join(root,'.openai','hosting.json');
try{
 const config=await readFile(hostingConfig);
 await mkdir(path.join(dist,'.openai'),{recursive:true});
 await writeFile(path.join(dist,'.openai','hosting.json'),config);
}catch(error){
 if(error.code!=='ENOENT')throw error;
}
}
