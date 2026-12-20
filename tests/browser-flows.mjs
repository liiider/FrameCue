// node tests/browser-flows.mjs [webkit|chromium]. Set FRAMECUE_PLAYWRIGHT to
// an installed Playwright package if it isn't in the project's module search path.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile, mkdtemp } from 'node:fs/promises';
import {references} from '../dist/references.js';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const playwright = createRequire(import.meta.url)(process.env.FRAMECUE_PLAYWRIGHT || 'playwright');
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
// Use numeric loopback so an offline cache miss does not need DNS.
const origin = 'https://127.0.0.1:54179';
const engine = process.argv[2] || 'webkit';
assert.ok(['webkit','chromium'].includes(engine));
const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp'};
const weather = [];
async function files(route) {
  const u=new URL(route.request().url());
  if(u.origin!==origin)return route.abort();
  if(u.pathname==='/device-check'){
    if(route.request().method()==='POST')return route.fulfill({status:204});
    const body=await readFile(new URL('../server/device-check.html',import.meta.url));
    return route.fulfill({body,contentType:'text/html; charset=utf-8'});
  }
  if(u.pathname.startsWith('/api/')) {
    weather.push(u.pathname);
    return route.fulfill({status:503,contentType:'application/json',body:'{}'});
  }
  const dest=path.join(dist,u.pathname==='/'?'index.html':u.pathname);
  if(path.relative(dist,dest).startsWith('..'))return route.abort();
  try {
    const body=await readFile(dest);
    return await route.fulfill({body,contentType:types[path.extname(dest)]||'application/octet-stream'});
  }catch(e){if(e.code!=='ENOENT')throw e;return route.fulfill({status:404,body:'Missing asset'});}
}
async function jpeg(name) {
  return {name:name+'.jpg',mimeType:'image/jpeg',buffer:await readFile(path.join(dist,'media',name+'.jpg'))};
}
async function noOverflow(page,label) {
  const sizes=await page.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);
  assert.ok(sizes[0]<=sizes[1]+1,label+' overflows at '+sizes.join('/'));
}
async function viewfinderColor(page) {
  const image=await page.locator('.view-stage').screenshot();
  return page.evaluate(async encoded=>{
    const img=new Image();img.src='data:image/png;base64,'+encoded;await img.decode();
    const canvas=document.createElement('canvas');canvas.width=40;canvas.height=32;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,40,32);
    const pixels=ctx.getImageData(0,0,40,32).data;let chroma=0;
    for(let i=0;i<pixels.length;i+=4){
      const [r,g,b]=pixels.subarray(i,i+3);
      chroma+=Math.max(r,g,b)-Math.min(r,g,b);
    }
    return chroma/(40*32);
  },image.toString('base64'));
}
async function decoded(page,selector) {
  await page.waitForFunction(s=>{const img=document.querySelector(s);return img?.complete&&img.naturalWidth>0;},selector);
}
const browser=await playwright[engine].launch({timeout:10000});
const options={viewport:{width:375,height:667},isMobile:true,hasTouch:true,locale:'zh-CN',timezoneId:'Asia/Shanghai'};
const ctx=await browser.newContext({...options,serviceWorkers:'block'});
const errors=[];
ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
ctx.setDefaultTimeout(7000);
await ctx.route(/^https?:/,files);
// Test fallback to the system picker, using real local JPEGs and a simulated permission denial.
await ctx.addInitScript(()=>{
  if(!navigator.mediaDevices)Object.defineProperty(navigator,'mediaDevices',{value:{}});
  Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:()=>Promise.reject(new DOMException('Test denial','NotAllowedError'))});
});
try {
  console.log('Testing',engine,browser.version(),'with bundled assets and unavailable weather');
  const probe=await ctx.newPage();
  await probe.goto(origin+'/device-check');
  const posted=probe.waitForRequest(r=>r.method()==='POST'&&r.url()===origin+'/device-check',{timeout:35000});
  await probe.locator('#run').click();
  const report=(await posted).postDataJSON();
  assert.deepEqual(Object.keys(report).sort(),['checks','iPhone','source','viewport']);
  assert.equal(report.source,'sample');
  for(const key of ['home','reference','matching','scan','tone','storage','secure']){
    assert.equal(report.checks[key],true,'Device check failed: '+key);
  }
  await probe.close();
  console.log('PASS device self-check with on-device retrieval and no photo in the report');
  let p=await ctx.newPage();
  await p.goto(origin);
  await decoded(p,'.hero-photo');
  await noOverflow(p,'Home');if(process.env.FRAMECUE_SCREENSHOTS)await p.screenshot({path:path.join(process.env.FRAMECUE_SCREENSHOTS,'framecue-home-375.png')});
  assert.equal(await p.locator('#tabs a:visible').count(),4);
  assert.equal(await p.locator('#app button:visible').count(),2,'home offers only the two input methods');
  const chooser=p.waitForEvent('filechooser');
  await p.locator('.home-inputs [data-c="pick"]').click();
  assert.equal((await chooser).isMultiple(),true);
  assert.equal(new URL(p.url()).hash,'','cancelling a picker leaves the landing page in place');
  await p.locator('[data-c="open"]').click();
  await p.locator('[data-c="native"]').waitFor();
  await p.locator('#image-pick').setInputFiles([await jpeg('pier'),await jpeg('ridge'),await jpeg('pier')]);
  await p.locator('[data-choice]').first().waitFor();
  assert.equal(await p.locator('[data-choice]').count(),2,'duplicate views should collapse');
  await noOverflow(p,'Scan results');
  const scanUrl=p.url();
  await p.locator('.scene-matches[aria-busy=true]').first().waitFor({state:'hidden',timeout:20000});
  const relatedIds=await p.locator('[data-match]').evaluateAll(links=>links.map(el=>el.dataset.match));
  assert.ok(relatedIds.includes('sunset-pier')&&relatedIds.includes('winter-forest'),JSON.stringify(relatedIds));
  await p.locator('[data-match]').first().click();
  await decoded(p,'.detail-photo');
  await p.locator('[data-go^="scan/"]').click();
  await p.waitForURL(scanUrl);
  await p.locator('[data-choice]').first().waitFor();
  await p.reload();
  await p.locator('[data-choice]').first().waitFor();
  assert.equal(await p.locator('[data-choice]').count(),2);
  console.log('PASS matched reference, return to same scan, refresh and recover candidates');
  console.log('PASS denied camera, import photos, distinct scan results');
  await p.locator('[data-choice="1"]').click();
  await p.waitForURL('**/#follow/**');
  await p.locator('.ref-caption').waitFor();
  await p.locator('.scan-overview summary').click();
  await decoded(p,'.crop-map img');
  const inside=await p.locator('.crop-map span').evaluate(el=>{
    const box=el.getBoundingClientRect(),image=el.parentElement.getBoundingClientRect();
    return box.width>0 && box.height>0 && box.left>=image.left-1 && box.top>=image.top-1 && box.right<=image.right+1 && box.bottom<=image.bottom+1;
  });
  assert.ok(inside,'recommended framing box must fit the original scan');
  await p.locator('canvas.still').waitFor();
  assert.ok((await p.locator('[data-c="capture"]').innerText()).includes('采用'),'the imported photo is ready without a second selection');
  const slider=p.locator('input[type="range"]').first();
  await slider.fill('80');
  await slider.dispatchEvent('input');
  assert.ok(await p.locator('.ghost').evaluate(el=>Number(getComputedStyle(el).opacity)>.7));
  if(await p.locator('[data-c="grid"]').getAttribute('aria-pressed')==='true')await p.locator('[data-c="grid"]').click();
  await slider.fill('0');
  const originalChroma=await viewfinderColor(p);
  await p.locator('.film-tools summary').click();
  await p.locator('[data-film="mono"]').click();
  assert.ok(originalChroma>8 && await viewfinderColor(p)<originalChroma*.2,'viewfinder visibly previews monochrome');
  await p.locator('[data-film="original"]').click();
  await p.locator('.film-tools summary').click();
  await p.evaluate(()=>window.scrollTo(0,0));
  await noOverflow(p,'Alignment');if(process.env.FRAMECUE_SCREENSHOTS)await p.screenshot({path:path.join(process.env.FRAMECUE_SCREENSHOTS,'framecue-align-375.png')});
  await p.locator('[data-c="capture"]').click();
  await p.locator('[data-compare="reference"]').click();
  await p.locator('[data-preview="reference"]:visible').waitFor();
  assert.equal(await p.locator('[data-preview="photo"]:visible').count(),0);
  await p.locator('[data-compare="photo"]').click();
  await p.locator('[data-preview="photo"]:visible').waitFor();
  await p.locator('[data-c="save"]').click();
  await p.waitForURL('**/#photo/**');
  await decoded(p,'.detail-photo');
  const photoUrl=p.url();
  const dims=await p.locator('.detail-photo').evaluate(el=>[el.naturalWidth,el.naturalHeight]);
  assert.ok(dims.every(x=>x>100));
  await p.reload();
  await decoded(p,'.detail-photo');
  assert.deepEqual(await p.locator('.detail-photo').evaluate(el=>[el.naturalWidth,el.naturalHeight]),dims);
  const reading=p.waitForEvent('download');
  await p.locator('[data-action="export"]').click();
  const download=await reading;
  assert.ok(/^FrameCue-.*\.jpg$/.test(download.suggestedFilename()));
  const exported=await readFile(await download.path());
  assert.deepEqual([...exported.subarray(0,3)],[255,216,255]);
  assert.ok(exported.length>3000);
  console.log('PASS photo export yields a real JPEG download');
  await p.locator('[data-look="mono"]').click();
  await p.locator('[data-action="save-look"]').click();
  await p.waitForFunction(original=>location.href!==original,photoUrl);
  await decoded(p,'.detail-photo');
  const copyUrl=p.url();
  assert.notEqual(copyUrl,photoUrl);
  const tint=await p.locator('.detail-photo').evaluate(image=>{
    const c=document.createElement('canvas');c.width=24;c.height=20;
    const context=c.getContext('2d');context.drawImage(image,0,0,24,20);
    const pixels=context.getImageData(0,0,24,20).data;
    let different=0;
    for(let i=0;i<pixels.length;i+=4)different+=Math.max(pixels[i],pixels[i+1],pixels[i+2])-Math.min(pixels[i],pixels[i+1],pixels[i+2]);
    return different/(24*20);
  });
  assert.ok(tint<4,'grayscale copy has a color cast');
  assert.equal(await p.locator('[data-go="album"]:visible').count(),1);
  await p.locator('[data-back]').click();
  await p.locator('[data-go^="photo/"]').first().waitFor();
  await p.reload();
  await p.locator('[data-go^="photo/"]').first().waitFor();
  assert.equal(await p.locator('[data-go^="photo/"]').count(),2);
  await p.goto(copyUrl);
  await decoded(p,'.detail-photo');
  p.once('dialog',d=>d.accept());
  await p.locator('.plan-extra summary').click();
  await p.locator('[data-remove]').click();
  await p.locator('[data-go^="photo/"]').waitFor();
  assert.equal(await p.locator('[data-go^="photo/"]').count(),1);
  console.log('PASS alignment, capture, JPEG dimensions, grayscale copy and delete preserving original');
  await p.locator('a[href="#timing"]').click();
  await p.locator('[data-day="0"]').waitFor();
  assert.equal(await p.locator('[data-act="shoot"]:visible').count(),0);
  await p.locator('[data-scope="now"]').click();
  assert.equal(await p.locator('[data-act="shoot"]:visible').count(),1);
  assert.equal(await p.locator('[data-act="save"]:visible').count(),0);
  await p.locator('[data-scope="window"]').click();
  assert.equal(await p.locator('[data-day]').count(),5);
  await p.locator('[data-act="search"]').click();
  const city=p.locator('[data-place]').nth(1);
  const cityName=await city.locator('strong').innerText();
  await city.click();
  await p.locator('[data-day="1"]').click();
  await p.locator('[data-window="sunset"]').click();
  await noOverflow(p,'Planner');
  await p.locator('[data-act="save"]').click();
  await p.waitForFunction(()=>document.querySelector('[data-act="save"]')?.disabled);
  await p.locator('a[href="#album"]').click();
  await p.locator('[data-kind="plan"]').click();
  await p.locator('.plan-item').waitFor();
  assert.ok((await p.locator('.plan-item').innerText()).includes(cityName));
  assert.ok(weather.includes('/api/weather'));
  await noOverflow(p,'Saved plan');
  console.log('PASS city, five days, select window, unavailable weather, saved plan');
  await p.locator('a[href="#refs"]').click();
  await p.locator('#ref-upload').setInputFiles(await jpeg('sea'));
  await p.waitForURL('**/#detail/**');
  const customUrl=p.url();
  await decoded(p,'.detail-photo');
  await p.locator('[data-back]').click();
  await p.locator('[data-filter="我导入的"][aria-pressed=true]').waitFor();
  await p.locator('[data-filter="我导入的"]').click();
  assert.equal(await p.locator('.reference-library .reference-card').count(),1,'imported references can be found independently');
  await p.locator('.reference-library .reference-card').click();
  await p.waitForURL(customUrl);
  await p.close();
  p=await ctx.newPage();
  await p.goto(customUrl);
  await decoded(p,'.detail-photo');
  await p.locator('[data-go^="follow/"]').click();
  await p.locator('.ref-caption').waitFor();
  assert.equal(await p.locator('.finder-idle [data-c="capture"]').count(),0,'a reference preview must never offer a shutter');
  await p.locator('.finder-idle .primary[data-c="open"]').waitFor();
  await p.locator('[data-c="back"]').click();
  await p.locator('[data-go^="timing/"]').click();
  await p.locator('[data-day="1"]').click();
  await p.locator('[data-window="sunset"]').click();
  await p.locator('[data-act="save"]').click();
  await p.waitForURL('**/#album');
  const planned=p.locator('.plan-item').filter({has:p.locator('[data-go^="follow/"]')}).first();
  await planned.locator('[data-go^="follow/"]').click();
  await p.locator('.ref-caption').waitFor();
  assert.ok((await p.locator('.finder-advice').innerText()).includes(cityName),'camera retains the selected plan');
  assert.equal(new URL(p.url()).hash.replace('#follow/','#detail/'),new URL(customUrl).hash);
  await p.locator('[data-c="back"]').click();
  await planned.waitFor();
  console.log('PASS saved plan returns to its imported reference and back to the plan');
  await p.goto(customUrl);
  await decoded(p,'.ref-detail .detail-photo');
  p.once('dialog',d=>d.accept());
  await p.locator('.ref-detail [data-remove]').click();
  await p.waitForURL('**/#refs');
  await p.locator('#tabs a[href="#album"]').click();
  await p.locator('[data-kind="plan"]').click();
  const orphan=p.locator('.plan-item').filter({hasText:'原参考图已移除'}).first();
  await orphan.locator('[data-go="scan"]').click();
  await p.waitForURL('**/#scan/**');
  await p.locator('[data-c="back"]').click();
  await orphan.waitFor();
  console.log('PASS removing an imported reference preserves its plan and offers a working capture path');
  await p.goto(photoUrl);
  await decoded(p,'.detail-photo');
  await p.goto(origin+'/#timing');
  await p.waitForFunction(city=>document.querySelector('.fp-place')?.textContent.includes(city),cityName);
  console.log('PASS tab close and reopen; persisted imported reference, photo and city');
  const withoutLocation=await ctx.newPage();
  await withoutLocation.addInitScript(()=>Object.defineProperty(navigator,'geolocation',{value:undefined}));
  await withoutLocation.goto(origin+'/#timing');
  await withoutLocation.locator('[data-act="search"]').click();
  assert.equal(await withoutLocation.locator('.fp-locate').count(),0);
  await withoutLocation.locator('[data-place]').first().click();
  await withoutLocation.locator('[data-act="save"]').waitFor();
  await withoutLocation.close();
  console.log('PASS place selection without device location');
  for(const [width,height] of [[320,568],[375,667],[414,750],[768,1024]]){
    await p.setViewportSize({width,height});
    for(const [hash,selector] of [['home','.hero-photo'],['refs','.gallery-grid .reference-card'],['timing','.fp-card'],['album','.journal']]){
      await p.goto(origin+'/#'+hash);
      await p.locator(selector).first().waitFor();
      await noOverflow(p,width+'px '+hash);
      if(hash==='home'){
        assert.ok(await p.locator('.home-inputs [data-c="pick"]').evaluate(button=>
          button.getBoundingClientRect().bottom<=document.querySelector('#tabs').getBoundingClientRect().top),'both input controls fit above the tabs');
      }
      if(width===414&&process.env.FRAMECUE_SCREENSHOTS)
        await p.screenshot({path:path.join(process.env.FRAMECUE_SCREENSHOTS,'framecue-'+hash+'-414.png')});
    }
  }
  assert.deepEqual(errors,[]);
  console.log('PASS all tabs at 320, 375, 414 and 768px, both home inputs in view, no uncaught errors');

  if(engine==='chromium'){
    // Record a real seekable video in an isolated browser page. This exercises
    // the native system-camera recording import used by local HTTP previews.
    const clipDir=await mkdtemp(path.join(tmpdir(),'framecue-e2e-clip-'));
    const rec=await browser.newContext({viewport:{width:360,height:260},recordVideo:{dir:clipDir,size:{width:360,height:260}}});
    const scene=await rec.newPage(),clip=scene.video();
    let clipPath;
    try{
      const sources=await Promise.all(['pier','ridge','sea'].map(async name=>'data:image/jpeg;base64,'+(await jpeg(name)).buffer.toString('base64')));
      await scene.setContent('<img style="width:100vw;height:100vh;object-fit:cover;position:absolute;inset:0">');
      for(const source of sources){
        await scene.locator('img').evaluate(async(el,src)=>{el.src=src;await el.decode();},source);
        await scene.waitForTimeout(850);
      }
      await rec.close();
      clipPath=await clip.path();
      const video={name:'scan.webm',mimeType:'video/webm',buffer:await readFile(clipPath)};
      assert.ok(video.buffer.length>1000,'test recording must be finalized');
      await p.goto(origin+'/#home');
      await p.locator('#image-pick').setInputFiles(video);
      await p.locator('[data-choice]').first().waitFor();
      assert.ok(await p.locator('[data-choice]').count()>=2,'video must produce different views');
      await p.locator('.scene-matches[aria-busy=true]').first().waitFor({state:'hidden',timeout:20000});
      const videoHits=await p.locator('[data-match]').evaluateAll(nodes=>nodes.map(n=>n.dataset.match));
      assert.ok(videoHits.includes('sunset-pier')&&videoHits.includes('winter-forest'),JSON.stringify(videoHits));
      console.log('PASS imported a real multi-scene video, decoded and sampled multiple views');
    }finally{await rec.close();}
    // Exercise real HTMLVideoElement/MediaStreamTrack/Canvas capture without
    // requesting a physical camera or writing to a user's photo library.
    const live=await browser.newContext({...options,serviceWorkers:'block'});
    try{
      live.setDefaultTimeout(7000);await live.route(/^https?:/,files);
      await live.addInitScript(()=>{
        globalThis.qaStreams=[];
        Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>{
          const c=document.createElement('canvas');c.width=640;c.height=480;
          const g=c.getContext('2d'),im=new Image();im.src='/media/pier.jpg';await im.decode();
          let n=0;const paint=()=>{
            g.drawImage(im,0,0,c.width,c.height);
            g.fillStyle='#fa4036';g.fillRect((n++%9)*60,50,96,210);
          };paint();
          const stream=c.captureStream(15),interval=setInterval(paint,100);
          globalThis.qaStreams.push(stream);
          const track=stream.getVideoTracks()[0],stop=track.stop.bind(track);
          track.stop=()=>{clearInterval(interval);stop();};
          return stream;
        }});
      });
      const livePage=await live.newPage();await livePage.goto(origin);
      await livePage.locator('[data-c="open"]').click();
      await livePage.locator('[data-c="scan"]').click();
      await livePage.locator('[data-c="finish"]').click();
      await livePage.locator('[data-choice]').first().waitFor();
      assert.ok(await livePage.evaluate(()=>qaStreams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))),'scan release');
      await livePage.locator('[data-match="sunset-pier"]').first().waitFor();
      await livePage.locator('[data-choice]').first().click();
      await livePage.locator('.ref-caption').waitFor();
      await livePage.locator('[data-c="open"]').click();
      await livePage.locator('.film-tools summary').click();
      await livePage.locator('[data-film="mono"]').click();
      assert.equal(await livePage.locator('[data-film="mono"]').getAttribute('aria-pressed'),'true');
      await livePage.locator('[data-c="capture"]').click();
      await livePage.locator('[data-c="save"]').click();
      await livePage.waitForURL('**/#photo/**');await decoded(livePage,'.detail-photo');
      assert.equal(await livePage.locator('[data-look="mono"]').getAttribute('aria-pressed'),'true');
      await livePage.locator('[data-look="original"]').click();
      assert.equal(await livePage.locator('[data-look="original"]').getAttribute('aria-pressed'),'true');
      assert.ok(await livePage.evaluate(()=>qaStreams.length===2&&qaStreams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))),'capture release');
      console.log('PASS simulated rear camera, real video frames, live scan, live alignment, shutter, both streams stopped');
    }finally{await live.close();}
  }
  // WebKit's worker process cannot use Playwright's main-page request routing.
  // Prime native CacheStorage through the intercepted page, then give only worker
  // precache fetches a fixture transport. Activation and offline FetchEvents use the
  // actual browser service worker, generated app code, and real on-device Cache API.
  if(engine==='webkit'){
    const sw=await readFile(path.join(dist,'sw.js'),'utf8');
    const swContext=await browser.newContext({...options,serviceWorkers:'allow'});
    const bootstrap=origin+'/.qa/install';
    const plug=`const transportCache='framecue-test-transport';
Cache.prototype.addAll=async function(requests){
 const source=await caches.open(transportCache);
 for(const request of requests){
   const response=await source.match(request);
   if(!response)throw Error('Missing precache fixture '+request.url);
   await this.put(request,response);
 }
};\n`;
    try {
      await swContext.route(/^https?:/,async route=>{
        const url=route.request().url();
        if(url===bootstrap)return route.fulfill({contentType:'text/html',body:'<title>FrameCue test bootstrap</title>'});
        if(url===origin+'/sw.js')return route.fulfill({contentType:'text/javascript',body:plug+sw});
        return files(route);
      });
      const online=await swContext.newPage();
      online.setDefaultTimeout(7000);await online.goto(bootstrap);
      const urls=JSON.parse(sw.match(/const files=(\[[^;]+\]);/)[1]);
      await online.evaluate(async urls=>{
        const c=await caches.open('framecue-test-transport');
        await c.addAll(urls.map(url=>new Request(url,{cache:'reload'})));
      },urls);
      await online.evaluate(()=>navigator.serviceWorker.register('/sw.js'));
      await online.waitForFunction(()=>!!navigator.serviceWorker.controller);
      const prepared=await online.evaluate(()=>new Promise(resolve=>{
        const channel=new MessageChannel();
        channel.port1.onmessage=e=>resolve(e.data);
        navigator.serviceWorker.controller.postMessage('prepare-offline',[channel.port2]);
      }));
      assert.equal(prepared.ready,true);
      const cached=await online.evaluate(async()=>{
        const names=await caches.keys(),keys=[];
          for(const name of names.filter(x=>/^framecue-(shell|gallery|model)-/.test(x))){
          for(const req of await (await caches.open(name)).keys())keys.push(new URL(req.url).pathname);
        }
        await caches.delete('framecue-test-transport');
        return keys;
      });
      assert.deepEqual(cached.sort(),urls.sort());
      // Disable the fixture and close its only tab. The unreachable origin
      // supplies no HTTP responses after reopening, as the probe below checks.
      await swContext.unrouteAll();
      await online.close();
      const offline=await swContext.newPage();
      offline.setDefaultTimeout(7000);
      await offline.goto(origin,{timeout:7000});
      await decoded(offline,'.hero-photo');
      const networkAvailable=await offline.evaluate(async()=>{
        const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),3000);
        try{await fetch('/.qa/unserved',{signal:abort.signal});return true;}
        catch{return false;}finally{clearTimeout(timer);}
      });
      assert.equal(networkAvailable,false,'the origin must have no network response');
      await offline.locator('a[href="#refs"]').click();
      const photos=offline.locator('.reference-image img');
      await photos.first().waitFor();
      assert.equal(await photos.count(),references.length);
      for(const photo of await photos.all()){
        await photo.scrollIntoViewIfNeeded();
        await photo.evaluate(image=>image.decode());
      }
      await offline.locator('a[href="#timing"]').click();
      await offline.locator('[data-window]').first().waitFor();
      console.log('PASS WebKit cold reopen, offline cover, all reference photos and planner');
    }finally{await swContext.close();}
  }
  const {verifyReviewHistory}=await import('./review-history.mjs');
  await verifyReviewHistory(ctx,origin,await jpeg('pier'));
}catch(e){
  const active=ctx.pages().at(-1);
  if(active)console.error('At',active.url(), await active.locator('body').innerText(), errors);
  throw e;
}finally{
  await ctx.close();
  await browser.close();
}
