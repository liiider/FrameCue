// Produce an internal, static visual review from two real browser runs.
// No user photos, work databases or production credentials are read here.
import {readFile,writeFile} from 'node:fs/promises';
import {join,relative,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import jpeg from 'jpeg-js';
import {references} from '../dist/references.js';
import {readGallery} from './catalog-publish.mjs';
import {downsample} from './photo-features.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const [input,output,mode]=process.argv.slice(2);
if(!input||!output||!output.endsWith('.html')||mode&&mode!=='--inline'){
 throw Error('Usage: node tools/gallery-report.mjs <test results> <new html file> [--inline]');
}
const json=async path=>JSON.parse(await readFile(path,'utf8'));
const samples=join(root,'tests/reference-scenes');
const {model}=await json(join(root,'dist/scene-index.json'));
const {manifest,rows}=await readGallery(join(root,'dist/catalog'),model);
const library=new Map([...references,...rows].map(r=>[r.id,r]));
const photos={},cases=[];
const engines=['chromium','webkit'];
const subjects=await json(join(samples,'hybrid-expectations.json'));
// Avoid embedding all original fixtures and full-size starter images. Use
// existing thumbnails unchanged and resize large inputs without cropping.
async function preview(path){
 const bytes=await readFile(path);
 if(bytes.length<=48000)return bytes;
 const image=jpeg.decode(bytes,{useTArray:true,maxResolutionInMP:6,maxMemoryUsageInMB:96});
 const scale=Math.min(1,400/Math.max(image.width,image.height));
 const width=Math.round(scale*image.width),height=Math.round(scale*image.height);
 return jpeg.encode({width,height,data:downsample(image,width,height)},76).data;
}
async function photo(id,record,path){
 if(Object.hasOwn(photos,id))return;
 const {source,licenseUrl,license,author,subject,title,clue,alt,cue,name}=record;
 assert.ok(source.startsWith('https://')&&licenseUrl.startsWith('https://'));
 const src=mode==='--inline'?'data:image/jpeg;base64,'+(await preview(path)).toString('base64'):
   relative(dirname(resolve(output)),path).replaceAll('\\','/');
 photos[id]={src,source,licenseUrl,license,author,subject,title,clue,alt,cue,name};
}
for(const group of ['daily','acceptance']){
 const examples=await json(join(samples,group+'.json'));
 const reports=await Promise.all(engines.map(e=>json(join(input,e+'-'+group+'-'+library.size+'.json'))));
 assert.ok(reports.every(r=>r.report.size===library.size&&r.traces.length===examples.length));
 for(const [i,example] of examples.entries()){
   const {file,expected}=example;
   assert.match(file,/^[a-z0-9-]+\.jpg$/i);
   await photo(file,example,join(samples,file));
   const daily=group==='daily',labels=new Set(daily?expected:expected.map(id=>library.get(id).subject));
   const topics=subjects[file.slice(0,-4)]||[];
   if(!daily)for(const ref of rows)if(topics.includes(ref.topic))labels.add(ref.subject);
   const item={file,group,labels:[...labels]};
   for(const [j,engine] of engines.entries()){
     const trace=reports[j].traces[i];
     assert.equal(trace.file,file);
     assert.deepEqual(trace.expected,expected);
     assert.ok(trace.results.length<=3);
     item[engine]=[];
     for(const {id,hit,subject} of trace.results){
       const r=library.get(id);
       assert.equal(r.subject,subject);
       assert.equal(hit,daily?expected.includes(subject):expected.includes(id)||topics.includes(r.topic));
       const path=r.remote?'catalog/preview/'+r.thumbHash+'.jpg':r.src.slice(1);
       await photo(id,r,join(root,'dist',path));
       item[engine].push({id,hit});
     }
   }
   cases.push(item);
 }
}
const payload=JSON.stringify({photos,cases,revision:manifest.revision,size:library.size}).replaceAll('<','\\u003c');
const template=await readFile(new URL('gallery-report.html',import.meta.url),'utf8');
assert.equal(template.split('<!--DATA-->').length,2);
await writeFile(output,template.replace('<!--DATA-->',()=>payload),{flag:'wx'});
console.log('Reviewed',cases.length,'cases × 2 browsers with',Object.keys(photos).length,'unique pictures in',output);
