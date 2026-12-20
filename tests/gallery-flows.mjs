import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {chromium,webkit} from 'playwright';
import {readGallery} from '../tools/catalog-publish.mjs';
import {references} from '../dist/references.js';

const engine=process.argv[2]||'chromium';
const project=fileURLToPath(new URL('../',import.meta.url));
const root=process.env.FRAMECUE_TEST_ROOT||project;
const dist=join(root,'dist'),dir=join(dist,'catalog');
const model=JSON.parse(await readFile(join(dist,'scene-index.json'))).model;
const gallery=await readGallery(dir,model);
const count=references.length;
assert.ok(gallery.manifest.batches.length>=2,'Need two independent shards to test incremental updates');
const version=(revision,batches)=>({format:1,model,revision,batches,count:batches.reduce((n,b)=>n+b.count,0)});
const [a,b]=gallery.manifest.batches;
let edition=version(1,[a]),damaged='',down=false,lag=false;
const paths=[];
const service=spawn(process.execPath,['server/serve.mjs'],{cwd:root,windowsHide:true,env:{...process.env,
 FRAMECUE_HOST:'127.0.0.1',FRAMECUE_PORT:'0',FRAMECUE_TLS_KEY:'',FRAMECUE_TLS_CERT:''}});
let browser,proxy,page;
const screenshot=async label=>{
 if(process.env.FRAMECUE_SCREENSHOTS)await page.screenshot({animations:'disabled',path:join(process.env.FRAMECUE_SCREENSHOTS,engine+'-hybrid-'+label+'.png')});
};
try{
 const [data]=await once(service.stdout,'data',{signal:AbortSignal.timeout(8000)});
 const upstream=String(data).match(/http:\/\/localhost:\d+/)[0].replace('localhost','127.0.0.1');
 const live=await fetch(upstream+'/catalog/current.json');
 assert.deepEqual(await live.json(),gallery.manifest);
 assert.match(live.headers.get('cache-control'),/no-store/);
 for(const path of ['/catalog/editions/'+gallery.manifest.revision+'.json','/SERVER/index.js','/catalog%5Ccurrent.json','/Catalog/current.json']){
   assert.equal((await fetch(upstream+path,{method:'HEAD'})).status,404,path);
 }
 proxy=createServer(async(req,res)=>{
   try{
     const path=req.url;
     if(path.startsWith('/catalog/'))paths.push(path);
     if(down){res.writeHead(503).end('offline');return;}
     if(path==='/catalog/current.json'){
       res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(edition));
       return;
     }
     if(lag&&path===lag.path){lag.enter();await lag.release;}
     const upstreamResponse=await fetch(upstream+path);
     const bytes=Buffer.from(await upstreamResponse.arrayBuffer());
     if(path===damaged||damaged==='previews'&&path.startsWith('/catalog/preview/'))bytes[bytes.length-1]^=7;
     res.writeHead(upstreamResponse.status,{'Content-Type':upstreamResponse.headers.get('content-type')||'application/octet-stream',
       'Cache-Control':'no-store'}).end(bytes);
   }catch{res.writeHead(503).end();}
 });
 proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
 const origin='http://127.0.0.1:'+proxy.address().port;
 const errors=[],external=[];
 browser=await ({chromium,webkit})[engine].launch();
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'zh-CN'});
 ctx.setDefaultTimeout(18000);
 ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 ctx.on('request',req=>{if(req.url().startsWith('http')&&!req.url().startsWith(origin+'/'))external.push(req.url());});
 page=await ctx.newPage();
 const waitCount=async n=>{
   await page.waitForFunction(n=>document.querySelector('.gallery-count')?.textContent.includes('· '+n+' 张'),n);
 };
 const finished=()=>page.waitForFunction(()=>document.querySelector('.gallery-count')?.textContent&&document.querySelector('[data-sync]')?.disabled===false);
 const status=async()=>page.evaluate(async()=>{
   const s=(await import('/remote-gallery.js')).galleryState();
   return {edition:s.edition,count:s.rows.length,online:s.online};
 });
 const remote=()=>page.locator('.reference-card[data-go^="detail/wc-"]').first();
 const firstPicture=()=>remote().locator('img[src]').evaluate(img=>img.decode());
 const visiblePictures=()=>page.waitForFunction(()=>{
   const visible=Array.from(document.querySelectorAll('.reference-card .reference-image')).filter(box=>{
     const {top,bottom}=box.getBoundingClientRect();
     return top<innerHeight&&bottom>0;
   });
   return visible.length>0&&visible.every(box=>box.querySelector('img')?.naturalWidth>0);
 });
 const go=hash=>page.goto(origin+'/#'+hash);
 const clean=()=>{paths.length=0;};
 const shardPaths=()=>paths.filter(p=>p.includes('/batches/'));
 const big=()=>paths.filter(p=>p.includes('/media/'));
 await go('help');
 await page.waitForFunction(()=>document.querySelector('[data-cache-status]')?.textContent.includes('已就绪'),null,{timeout:45000});
 await page.evaluate(async()=>{window.readGalleryState=(await import('/remote-gallery.js')).galleryState;});
 await page.waitForFunction(()=>!window.readGalleryState().busy);
 assert.equal((await status()).edition,1);
 assert.deepEqual(paths.sort(),['/catalog/batches/'+a.sha+'.bin','/catalog/current.json'].sort());
 // WebKit also reports an intentional integrity rejection as a page error.
 // Use an isolated document so errors in the app still fail the flow.
 const probe=await browser.newPage();
 await probe.goto(origin+'/gallery-codec.js');
 const fallback=await probe.evaluate(async()=>{
   const {matchesDigest,sha256}=await import('/gallery-codec.js');
   const bytes=new Uint8Array([12,34,56]),expected=await sha256(bytes);
   const saved=crypto.subtle;
   Object.defineProperty(crypto,'subtle',{value:undefined,configurable:true});
   try{return [await matchesDigest(bytes,expected),await matchesDigest(bytes,'0'.repeat(64))];}
   finally{Object.defineProperty(crypto,'subtle',{value:saved,configurable:true});}
 });
 await probe.close();
 assert.deepEqual(fallback,[true,false],'plain HTTP previews must also reject corrupt bytes');
 await go('refs');
 await waitCount(count+a.count);
 await page.waitForFunction(()=>document.querySelector('img[data-remote]')?.naturalWidth>0);
 await firstPicture();
 assert.equal(big().length,0);
 const previews=paths.filter(p=>p.includes('/preview/'));
 assert.ok(previews.length>0&&previews.length<20,previews.length);
 const id=(await remote().getAttribute('data-go')).split('/').at(-1);
 const picked=gallery.rows.find(r=>r.id===id);
 await remote().click();
 await page.locator('.detail-photo').evaluate(img=>img.decode());
 assert.deepEqual(big(),['/catalog/media/'+picked.hash+'.jpg']);
 assert.ok((await page.locator('.credit').first().innerText()).includes(picked.author));
 assert.ok(await page.locator('.credit a[href^="https://creativecommons.org/"]').count());
 await page.locator('[data-go^="follow/"]').click();
 await page.locator('.ref-caption').waitFor();
 await page.reload();
 await page.locator('.ref-caption').waitFor();
 assert.equal(big().length,1,'reopening and following use the cached original');
 console.log('PASS',engine,'only index on start, visible thumbnails only, one full photo on demand, offline follow persistence');
 await go('refs');
 await waitCount(count+a.count);
 await finished();
 clean();
 edition=version(2,[a,b]);
 damaged='/catalog/batches/'+b.sha+'.bin';
 await page.locator('[data-sync]').click();
 await page.locator('[data-gallery-hint]').filter({hasText:'沿用'}).waitFor();
 assert.deepEqual(shardPaths(),[damaged]);
 assert.equal((await status()).edition,1);
 await page.reload();await waitCount(count+a.count);await finished();
 assert.equal((await status()).edition,1,'corrupt update cannot displace durable v1');
 damaged='';clean();
 const {promise:entered,resolve:enter}=Promise.withResolvers();
 const {promise:release,resolve:resume}=Promise.withResolvers();
 lag={path:'/catalog/batches/'+b.sha+'.bin',enter,release};
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await entered;
 assert.equal((await status()).edition,1);
 resume();lag=false;
 await waitCount(count+a.count+b.count);await finished();
 assert.deepEqual(shardPaths(),['/catalog/batches/'+b.sha+'.bin']);
 assert.equal((await status()).edition,2);
 edition=version(1,[a]);clean();
 await page.locator('[data-sync]').click();await finished();
 assert.equal((await status()).edition,2);
 assert.equal(shardPaths().length,0);
 console.log('PASS partial download, corrupt HTTP 200, rollback refusal, automatic reconnect and one-shard update');
 edition=gallery.manifest;
 await page.locator('[data-sync]').click();
 await waitCount(count+gallery.rows.length);await finished();
 assert.equal(shardPaths().length,edition.batches.length-2);
 assert.equal(await page.locator('.reference-card').count(),36);
 await visiblePictures();
 await screenshot('library');
 const distant=page.locator('.reference-card img[data-remote]').last();
 assert.equal(await distant.getAttribute('src'),null,'offscreen gallery must stay lazy');
 await distant.evaluate(img=>img.scrollIntoView({block:'center',behavior:'instant'}));
 await visiblePictures();
 assert.ok(await distant.evaluate(img=>img.naturalWidth>0));
 assert.equal(big().length,0,'browsing must not request the full photos');
 console.log('PASS all visible thumbnails load on entry and after scrolling, without fetching originals');
 const firstPage=await page.locator('.reference-card').evaluateAll(nodes=>nodes.map(n=>n.dataset.go));
 await page.locator('[data-page="1"]').click();
 assert.ok(!(await page.locator('.reference-card').evaluateAll(nodes=>nodes.map(n=>n.dataset.go))).some(x=>firstPage.includes(x)));
 await page.locator('[data-page="-1"]').click();
 await page.locator('[data-local-only]').click();
 await waitCount(count+1);
 await page.locator('[data-local-only]').click();
 await waitCount(count+gallery.rows.length);
 const subject=gallery.rows.find(ref=>ref.topic==='falls')||picked;
 await page.locator('[data-filter="'+subject.category+'"]').click();
 if(await page.locator('[data-subject]').isVisible()){
   await page.locator('[data-subject]').selectOption(subject.subject);
   await waitCount([...references,...gallery.rows].filter(x=>x.category===subject.category&&x.subject===subject.subject).length);
 }
 for(const width of [320,375,414,768]){
   await page.setViewportSize({width,height:760});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'gallery width '+width);
 }
 await page.setViewportSize({width:390,height:844});
 await page.locator('[data-filter="全部"]').click();
 await waitCount(count+gallery.rows.length);
 console.log('PASS active gallery',count+gallery.rows.length,'photos; bounded page size, paging, topic, local filter, phone widths');
 const pickScene=async file=>{
   await go('home');
   // Hash navigation can resolve before the old scan's hidden picker unmounts.
   await page.locator('.hero-photo').waitFor();
   await page.locator('#image-pick').setInputFiles(file);
   await page.waitForURL('**/#scan/**');
 };
 const scan=async ref=>{
   await pickScene(join(dir,'media',ref.hash+'.jpg'));
   await page.locator('.scene-matches[aria-busy=false]').first().waitFor();
   assert.equal(await page.locator('[data-c=retry-matches]').count(),0);
   return page.locator('[data-match]').evaluateAll(els=>els.map(e=>e.dataset.match));
 };
 clean();
 const sample=gallery.rows.find(ref=>ref.id!==id&&ref.topic==='traffic')||gallery.rows.at(-1);
 assert.equal((await scan(sample))[0],sample.id);
 assert.ok(big().length>0&&big().length<=3);
 await page.locator('.scene-match img').first().evaluate(img=>img.decode());
 await screenshot('matches');
 await page.locator('[data-match]').first().click();
 await page.locator('[data-go^="follow/"]').click();
 await page.locator('canvas.still').waitFor();
 await page.reload();
 await page.locator('canvas.still').waitFor();
 await page.locator('.ghost').evaluate(img=>img.decode());
 assert.equal(await page.locator('.ghost').evaluate(img=>img.naturalWidth),sample.width);
 console.log('PASS online match retrieves original, preserves selected photo after refresh and keeps scan available');
 down=true;
 await page.close();
 page=await ctx.newPage();
 await go('refs');await finished();
 const local=await status();assert.equal(local.online,false);assert.equal(local.edition,edition.revision);
 assert.ok(await page.locator('img[data-remote]').count()>=2);
 assert.equal((await scan(sample))[0],sample.id);
 await page.locator('[data-match]').first().click();
 await page.locator('.detail-photo').evaluate(img=>img.decode());
 await page.locator('[data-go^="follow/"]').click();await page.locator('canvas.still').waitFor();
 await page.locator('[data-c=capture]').click();await page.locator('[data-c=save]').click();
 await page.waitForURL('**/#photo/**');
 await go('refs');await finished();clean();down=false;
 await page.evaluate(()=>window.dispatchEvent(new Event('online')));
 await waitCount(count+gallery.rows.length);await finished();
 assert.equal(shardPaths().length,0);
 assert.ok((await status()).online);
 console.log('PASS cold offline local-only mode, cached online image match, offline save, reconnect without index retransfer');
 // The local filter stays open while a second window saves a new reference.
 // The first window must not refetch that photo or require a reload.
 await page.locator('[data-local-only]').click();
 const peer=await ctx.newPage();
 const shared=gallery.rows.at(-3);
 clean();
 await peer.goto(origin+'/#detail/'+shared.id);
 await peer.locator('.detail-photo').evaluate(img=>img.decode());
 await page.waitForFunction(id=>!!document.querySelector('[data-go="detail/'+id+'"]'),shared.id,{timeout:5000});
 await peer.close();
 assert.deepEqual(big(),['/catalog/media/'+shared.hash+'.jpg']);
 await page.locator('[data-local-only]').click();
 await waitCount(count+gallery.rows.length);
 console.log('PASS a full photo saved by another tab becomes available offline without duplicate download');
 const cached=target=>page.evaluate(async id=>{
   const g=await import('/remote-gallery.js');
   return g.isAvailable(g.onlineReference(id));
 },target.id);
 const unseen=gallery.rows.at(-1);
 assert.ok(!await cached(unseen));
 damaged='/catalog/media/'+unseen.hash+'.jpg';
 await go('detail/'+unseen.id);
 await page.locator('[data-retry-image]').waitFor();
 assert.ok(!await cached(unseen));
 assert.ok((await status()).online,'a damaged file is not a network outage');
 damaged='';
 await page.locator('[data-retry-image]').click();
 await page.locator('.detail-photo').evaluate(img=>img.decode());
 assert.ok(await cached(unseen));
 console.log('PASS corrupt JPEG never cached, detail recovers on retry');
 down=true;
 const unreachable=gallery.rows.at(-2);
 assert.ok(!await cached(unreachable));
 await go('detail/'+unreachable.id);
 await page.locator('[data-retry-image]').waitFor();
 assert.ok(!(await status()).online,'HTTP 503 during a photo request should switch to local-only');
 await go('refs');
 await finished();
 assert.match(await page.locator('.gallery-count').innerText(),/^本机/);
 down=false;
 await page.locator('[data-sync]').click();
 await waitCount(count+gallery.rows.length);await finished();
 console.log('PASS server outage without offline signal and recovery via manual sync');
 if(process.argv.includes('--benchmark')){
   const {checkRetrieval}=await import('./hybrid-retrieval.mjs');
   await checkRetrieval(page,origin,gallery.rows,{engine});
   if(process.argv.includes('--daily'))await checkRetrieval(page,origin,gallery.rows,{engine,daily:true});
 }
 const nightMarket=()=>pickScene(join(project,'tests/reference-scenes/qatown6.jpg'));
 const matches=()=>page.locator('[data-match]').evaluateAll(els=>els.map(el=>el.dataset.match));
 const complete=()=>page.locator('.scene-matches[aria-busy=false]').first().waitFor();
 await nightMarket();await complete();
 const expected=await matches();
 const last=gallery.rows.find(r=>r.id===expected.at(-1));
 assert.ok(expected.length>1&&last,'Need multiple references with a remote alternative');
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 await page.close();
 const cold=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'zh-CN'});
 page=await cold.newPage();
 page.on('pageerror',e=>errors.push(e.message));
 page.setDefaultTimeout(18000);
 const delayed=Promise.withResolvers(),start=Promise.withResolvers();
 lag={path:'/catalog/batches/'+a.sha+'.bin',enter:start.resolve,release:delayed.promise};
 await go('home');
 await start.promise;
 const localResult=await scan(sample);
 assert.ok(!localResult.some(id=>id.startsWith('wc-')));
 const scanURL=page.url();
 delayed.resolve();lag=false;
 await page.waitForFunction(id=>document.querySelector('[data-match]')?.dataset.match===id,sample.id);
 assert.equal(page.url(),scanURL);
 assert.ok(await page.locator('[data-choice]').first().isEnabled());
 assert.deepEqual(errors,[]);
 console.log('PASS late initial index reuses a pending scan without changing the selected composition');
 const slow=Promise.withResolvers(),requested=Promise.withResolvers();
 lag={path:'/catalog/media/'+last.hash+'.jpg',enter:requested.resolve,release:slow.promise};
 try{
   await nightMarket();
   await page.waitForFunction(()=>document.querySelector('.scene-matches'));
   await Promise.race([requested.promise,complete().then(()=>{throw Error('Alternative did not load');})]);
   const first=page.locator('[data-match]').first();
   await first.waitFor({timeout:3800});
   assert.equal(await first.getAttribute('data-match'),expected[0]);
   await first.focus();
 }finally{slow.resolve();lag=false;}
 await complete();
 assert.deepEqual(await matches(),expected);
 assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('data-match')),expected[0]);
 console.log('PASS slow alternative never blocks the first match or moves focus');
 damaged='previews';
 await go('refs');await waitCount(count+gallery.rows.length);
 await page.locator('.reference-card .image-unavailable').first().waitFor();
 damaged='';
 await page.locator('[data-sync]').click();await finished();
 await firstPicture();
 assert.equal(await page.locator('.reference-card .image-unavailable').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS a failed thumbnail is retried when refreshing the same edition');
} catch(error){
 if(page){
   console.log(page.url(),(await page.locator('body').innerText().catch(()=>'' )).slice(0,250),paths.slice(-6));
   await screenshot('error').catch(()=>{});
 }
 throw error;
}finally{
 await browser?.close();proxy?.closeAllConnections();proxy?.close();service.kill();
}
