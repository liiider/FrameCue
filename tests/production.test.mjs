import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createLimiter} from '../server/request-limit.mjs';
import worker from '../server/worker.mjs';

test('server refuses an invalid port or an incomplete HTTPS configuration',()=>{
  for(const overrides of [{FRAMECUE_PORT:'-1'},{FRAMECUE_TLS_KEY:'key'},{FRAMECUE_TLS_CERT:'cert'}]){
    const result=spawnSync(process.execPath,['server/serve.mjs'],{windowsHide:true,timeout:4000,
      env:{...process.env,FRAMECUE_HOST:'127.0.0.1',FRAMECUE_PORT:'0',FRAMECUE_TLS_CERT:'',FRAMECUE_TLS_KEY:'',...overrides}});
    assert.equal(result.status,1);
    assert.match(result.stderr.toString(),/FRAMECUE_(PORT|TLS)/);
    assert.doesNotMatch(result.stderr.toString(),/at file:/);
  }
});

test('weather throttling isolates clients, bounds memory and expires',()=>{
 const allow=createLimiter(2,100,2);
 assert.ok(allow('a',0));assert.ok(allow('a',1));assert.ok(!allow('a',2));
 assert.ok(allow('b',3));assert.ok(!allow('c',4));
 assert.ok(allow('c',100));assert.ok(allow('b',101));assert.ok(allow('a',103));
});
test('production routes the shell, model and API separately and refuses write methods',async()=>{
 const paths=[];
 const env={ASSETS:{fetch:async req=>{
   const path=new URL(req.url).pathname;paths.push(path);
   return new Response(req.method==='HEAD'?null:'asset');
 }}};
 const request=(path,method='GET')=>worker.fetch(new Request('https://framecue.test'+path,{method}),env);
 const shell=await request('/');
 assert.equal(shell.status,200);
 assert.equal(shell.headers.get('X-Content-Type-Options'),'nosniff');
 assert.equal((await request('/model/mobile.bin','HEAD')).status,200);
 assert.equal((await request('/index.html','POST')).status,405);
 assert.equal((await request('/api/weather?lat=100&lon=0')).status,400);
 assert.equal((await request('/api/places?q=')).status,400);
 assert.deepEqual(paths,['/index.html','/model/mobile.bin']);
 for(let i=0;i<58;i++)await request('/api/places?q=');
 assert.equal((await request('/api/places?q=')).status,429);
});
test('both workers restrict gallery paths and keep revision and missing files fresh',async()=>{
 const embedded=(await import('../dist/server/index.js')).default;
 for(const service of [worker,embedded]){
 const paths=[],env={ASSETS:{fetch:async req=>{
   paths.push(new URL(req.url).pathname);
   return new Response('asset',{status:req.url.includes('/preview/')?404:200,headers:{'Cache-Control':'public, max-age=3600'}});
 }}};
 const get=path=>service.fetch(new Request('https://framecue.test'+path),env);
 assert.equal((await get('/catalog/current.json')).headers.get('cache-control'),'no-store');
 assert.match((await get('/catalog/batches/'+'0'.repeat(64)+'.bin')).headers.get('cache-control'),/immutable/);
 const missing=await get('/catalog/preview/'+'1'.repeat(64)+'.jpg');
 assert.equal(missing.status,404);
 assert.equal(missing.headers.get('cache-control'),'no-cache');
 for(const path of ['/catalog/editions/123.json','/catalog/media/abc.jpg','/catalog/.pending-test','/catalog/review.jsonl',
   '/catalog%5Ceditions/123.json','/Catalog/current.json','/catalog%2fcurrent.json','/SERVER/index.js','/.openai/hosting.json']){
   assert.equal((await get(path)).status,404,path);
 }
 assert.equal(paths.length,3);
 }
 assert.equal((await embedded.fetch(new Request('https://framecue.test/catalog/current.json'),{})).status,404);
});
