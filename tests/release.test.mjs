import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import app from '../dist/server/index.js';
import {references} from '../dist/references.js';
import {layoutSignature,layoutDistance} from '../dist/layout-match.js';
import {applyLook,looks,lookFilterMatrix} from '../dist/photo-look.js';
const dist=new URL('../dist/',import.meta.url);
const request=(path,method='GET')=>app.fetch(new Request('https://framecue.test'+path,{method}));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

test('the release serves the exact local shell, modules, gallery and icons with the correct MIME type',async()=>{
 const sw=await (await request('/sw.js')).text();
 const files=JSON.parse(sw.match(/const files=(\[.*?\]);/)[1]);
 const manifest=await (await request('/manifest.webmanifest')).json();
 assert.equal(manifest.display,'standalone');assert.equal(manifest.scope,'/');
 for(const expected of ['/app.js','/camera.js','/layout-match.js',...references.map(x=>x.src),...manifest.icons.map(x=>x.src)])assert.ok(files.includes(expected),expected);
 for(const path of files){
   const response=await request(path);assert.equal(response.status,200,path);
   assert.equal(digest(new Uint8Array(await response.arrayBuffer())),digest(await readFile(new URL(path.slice(1),dist))),path);
   if(path.endsWith('.js'))assert.match(response.headers.get('content-type'),/javascript/);
 }
 assert.equal(await (await request('/')).text(),await readFile(new URL('index.html',dist),'utf8'));
});
test('release handles unavailable routes, HEAD and invalid weather input',async()=>{
 assert.equal((await request('/unknown-path')).status,404);
 assert.equal((await request('/server/index.js')).status,404);
 assert.equal((await request('/app.js','POST')).status,405);
 const head=await request('/media/pier.jpg','HEAD');assert.equal(head.status,200);assert.equal(await head.text(),'');
 assert.equal((await request('/api/weather?lat=100&lon=0')).status,400);
 assert.equal((await request('/api/places?q=')).status,400);
});
test('layout signatures distinguish structure and tolerate a uniform exposure shift',()=>{
 function sample(vertical,offset=0){
  const p=new Uint8ClampedArray(40*40*4);
  for(let y=0;y<40;y++)for(let x=0;x<40;x++){
   const i=(y*40+x)*4,v=((vertical?x:y)<20?32:160)+offset;
   p.set([v,v,v,255],i);
  }
  return layoutSignature(p,40,40);
 }
 assert.ok(layoutDistance(sample(true),sample(true,12))<1e-12);
 assert.ok(layoutDistance(sample(true),sample(false))>.7);
});
test('viewfinder color matrix matches the pixels written to the JPEG',()=>{
 const pixel=[71,134,228,255];
 for(const look of looks){
  const matrix=lookFilterMatrix(look).split(' ').map(Number);
  const preview=Array.from({length:4},(_,i)=>{
   const row=matrix.slice(i*5,i*5+5);
   return Math.min(255,Math.max(0,Math.round(pixel.reduce((v,p,c)=>v+p*row[c],255*row[4]))));
  });
  assert.deepEqual(preview,Array.from(applyLook(new Uint8ClampedArray(pixel),look)),look.id);
 }
});
test('photo presets preserve the original option and generate distinct real output pixels',()=>{
 const input=[71,134,228,255,190,80,46,255];
 const graded=id=>Array.from(applyLook(new Uint8ClampedArray(input),looks.find(l=>l.id===id)));
 assert.deepEqual(graded('original'),input);
 assert.notDeepEqual(graded('warm'),graded('cool'));
 const mono=graded('mono');assert.equal(mono[0],mono[1]);assert.equal(mono[1],mono[2]);assert.equal(mono[7],255);
});