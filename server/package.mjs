import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {readGallery} from '../tools/catalog-publish.mjs';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function packagePWA(root,files){
  const {name,version}=JSON.parse(await readFile(path.join(root,'package.json')));
  const entries=new Map();
  for(const filename of [...files,'sw.js']){
    entries.set('dist/'+filename,await readFile(path.join(root,'dist',filename)));
  }
  for(const name of ['serve.mjs','weather.mjs','request-limit.mjs','worker.mjs','public-assets.mjs']){
    entries.set('server/'+name,await readFile(path.join(root,'server',name)));
  }
  const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
  entries.set('package.json',json({name,version,private:true,type:'module',scripts:{start:'node server/serve.mjs'}}));
  entries.set('wrangler.json',json({name,main:'server/worker.mjs',compatibility_date:'2026-01-01',
    assets:{directory:'./dist',binding:'ASSETS',run_worker_first:true,html_handling:'none'}}));
  entries.set('README.md',await readFile(path.join(root,'docs','deployment.md')));
  // Bound open files and memory even when the gallery contains thousands
  // of photos. Only assets named by the current edition may be packaged.
  const catalog=path.join(root,'dist/catalog');
  const model=digest(entries.get('dist/model/mobile.bin'));
  const edition=await readGallery(catalog,model);
  const content=new Map();
  for(const part of edition.manifest.batches)content.set('dist/catalog/batches/'+part.sha+'.bin',part.sha);
  for(const ref of edition.rows){
    content.set('dist/catalog/preview/'+ref.thumbHash+'.jpg',ref.thumbHash);
    content.set('dist/catalog/media/'+ref.hash+'.jpg',ref.hash);
  }
  entries.set('dist/catalog/current.json',json(edition.manifest));
  const checksums=json(Object.fromEntries([...entries].map(([key,bytes])=>[key,digest(bytes)]).concat([...content])));
  const folder=path.join(root,'release','FrameCue-'+version+'-'+digest(checksums).slice(0,12));
  entries.set('checksums.json',checksums);
  const directories=new Set([...content.keys(),...entries.keys()].map(name=>path.dirname(path.join(folder,name))));
  for(const dir of directories)await mkdir(dir,{recursive:true});
  async function emit(name,bytes){
    const output=path.join(folder,name);
    // An interrupted build can resume in the same folder. Do not open
    // thousands of already verified files for writing on every retry.
    try{
      if(!bytes.equals(await readFile(output)))throw Error('Conflicting release file: '+name);
    }
    catch(error){
      if(error.code!=='ENOENT')throw error;
      await writeFile(output,bytes,{flag:'wx'});
    }
  }
  const assets=[...content];
  for(let i=0;i<assets.length;i+=6){
    await Promise.all(assets.slice(i,i+6).map(async([name,sha])=>{
      const bytes=await readFile(path.join(root,name));
      if(digest(bytes)!==sha)throw Error('Unexpected catalog bytes for '+name);
      await emit(name,bytes);
    }));
  }
  // Write the manifest and checksums last so an interrupted build is visible.
  for(const [name,bytes] of entries)await emit(name,bytes);
  console.log('PWA package',folder);
}
