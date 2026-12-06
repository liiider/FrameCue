import {readFile,writeFile,mkdir,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url)),dist=path.join(root,'dist');
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.webmanifest':'application/manifest+json'};
const files=[];
async function collect(dir,prefix=''){
 for(const entry of await readdir(dir,{withFileTypes:true})){
   if(entry.name.startsWith('.')||entry.name==='server'||entry.name==='sw.js')continue;
   const name=prefix+entry.name;
   if(entry.isDirectory()){await collect(path.join(dir,entry.name),name+'/');continue;}
   if(mime[path.extname(name)])files.push(name);
 }
}
await collect(dist);files.sort();
const hash=createHash('sha256'),assets={};
for(const name of files){const bytes=await readFile(path.join(dist,name));hash.update(name).update(bytes);assets['/'+name]=[mime[path.extname(name)],bytes.toString('base64')];}
const swTemplate=await readFile(path.join(root,'server','sw-template.js'),'utf8');
const key=hash.update(swTemplate).digest('hex').slice(0,12);
const sw=swTemplate.replace('__BUILD__',key).replace('/*__URLS__*/[]',JSON.stringify(files.map(n=>'/'+n)));
await writeFile(path.join(dist,'sw.js'),sw);assets['/sw.js']=[mime['.js'],Buffer.from(sw).toString('base64')];
const weather=await readFile(path.join(root,'server','weather.mjs'),'utf8');
const worker=weather+'\nconst assets='+JSON.stringify(assets)+';\n'+`export default {async fetch(req){
const url=new URL(req.url);
if(url.pathname.startsWith('/api/'))return handleWeather(req);
if(req.method!=='GET'&&req.method!=='HEAD')return new Response(null,{status:405});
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
console.log('Built '+files.length+' assets · '+key);
