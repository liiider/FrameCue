import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {chromium,webkit} from 'playwright';
import {references} from '../dist/references.js';

const engine=process.argv[2]||'chromium';
const root=process.env.FRAMECUE_TEST_ROOT||fileURLToPath(new URL('../',import.meta.url));
// The 0.3 fixtures only label the starter references. Use a real base-only
// origin so SW requests and every browser exercise that exact pool.
const service=spawn(process.execPath,['server/serve.mjs','--base-only'],{cwd:root,env:{...process.env,
  FRAMECUE_HOST:'127.0.0.1',FRAMECUE_PORT:'0',FRAMECUE_TLS_KEY:'',FRAMECUE_TLS_CERT:''},windowsHide:true});
const shot=async(page,name)=>{
  if(process.env.FRAMECUE_SCREENSHOTS)await page.screenshot({path:process.env.FRAMECUE_SCREENSHOTS+'/'+engine+'-'+name+'.png'});
};
const input=async name=>({name:name+'.jpg',mimeType:'image/jpeg',buffer:await readFile(new URL('reference-scenes/'+name+'.jpg',import.meta.url))});
let browser;
try{
  const [data]=await once(service.stdout,'data',{signal:AbortSignal.timeout(8000)});
  const origin=String(data).match(/http:\/\/localhost:\d+/)[0].replace('localhost','127.0.0.1');
  for(const path of ['/device-check','/.openai/hosting.json','/server/index.js','/package.json','/tests/reference-scenes/field.json']){
    assert.equal((await fetch(origin+path)).status,404,path);
  }
  assert.equal((await fetch(origin+'/api/weather?lat=-95&lon=30')).status,400);
  const binary=await fetch(origin+'/model/mobile.bin',{method:'HEAD'});
  assert.equal(binary.headers.get('content-type'),'application/octet-stream');
  assert.equal(Number(binary.headers.get('content-length')),(await stat(join(root,'dist/model/mobile.bin'))).size);
  assert.equal((await fetch(origin+'/index.html',{method:'POST'})).status,405);
  console.log('PASS runtime serves only client assets and rejects invalid weather and write requests');
  browser=await ({chromium,webkit})[engine].launch();
  if(engine==='chromium'){
    const {checkRecovery}=await import('./recovery.mjs');
    await checkRecovery(browser,origin);
  }
  const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'zh-CN'});
  const errors=[],external=[];
  ctx.on('request',req=>{if(req.url().startsWith('http')&&!req.url().startsWith(origin+'/'))external.push(req.url());});
  ctx.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  ctx.setDefaultTimeout(18000);
  let page=await ctx.newPage();
  await page.goto(origin+'/#help');
  await page.waitForFunction(()=>document.querySelector('[data-cache-status]')?.textContent.includes('已就绪'),null,{timeout:35000});
  console.log('PASS service worker controls the app and reports a complete cache');
  await page.goto(origin+'/#refs');
  const cards=page.locator('.reference-card');
  await cards.first().waitFor();
  assert.equal(await cards.count(),references.length);
  await page.locator('.reference-image img').first().evaluate(img=>img.decode());
  await shot(page,'gallery');
  for(const cat of new Set(references.map(r=>r.category))){
    await page.locator('[data-filter="'+cat+'"]').click();
    assert.equal(await cards.count(),references.filter(r=>r.category===cat).length,cat);
    await cards.first().locator('img').evaluate(img=>img.decode());
  }
  console.log('PASS all gallery categories');
  if(['--benchmark','--regression','--field','--acceptance'].some(flag=>process.argv.includes(flag))){
    const {measureInBrowser}=await import('./field-retrieval.mjs');
    await measureInBrowser(page,origin);
    await page.goto(origin+'/#refs');
    await cards.first().waitFor();
  }
  await page.locator('#ref-upload').setInputFiles(await input('d16'));
  await page.waitForURL('**/#detail/**');
  const personal=page.url().split('/').at(-1);
  await page.close();
  // Stop the real server, not just interception on the original tab.
  const stopped=once(service,'exit');
  service.kill();
  await stopped;
  // WebKit's emulated offline mode can reject a navigation before dispatching
  // FetchEvent. The real origin is already stopped for both engines.
  if(engine==='chromium')await ctx.setOffline(true);
  page=await ctx.newPage();
  await page.goto(origin+'/');
  assert.equal(await page.evaluate(()=>fetch('/uncached-probe').then(()=>true,()=>false)),false);
  await page.locator('.hero-photo').evaluate(img=>img.decode());
  await page.goto(origin+'/#help');
  await page.waitForFunction(()=>document.querySelector('[data-cache-status]')?.textContent.includes('已就绪'));
  async function scan(name){
    await page.goto(origin+'/#home');
    await page.locator('.hero-photo').waitFor();
    await page.locator('#image-pick').setInputFiles(await input(name));
    await page.locator('[data-choice]').first().waitFor();
    await page.locator('.scene-matches[aria-busy="false"]').first().waitFor();
    const ids=await page.locator('[data-match]').evaluateAll(nodes=>nodes.map(n=>n.dataset.match));
    console.log('Offline scan',name,ids,await page.locator('.scene-matches').first().innerText());
    return ids;
  }
  assert.equal((await scan('d16'))[0],personal);
  await page.locator('[data-match]').first().click();
  await page.locator('.detail-photo').evaluate(img=>img.decode());
  await page.locator('[data-go^="follow/"]').click();
  await page.locator('.ref-caption').waitFor();
  await page.locator('canvas.still').waitFor();
  assert.ok(await page.locator('.ghost').evaluate(img=>Number(getComputedStyle(img).opacity)>0));
  await page.locator('[data-c=back]').click();
  await page.locator('[data-go^="scan/"]').click();
  await page.locator('[data-choice]').first().waitFor();
  console.log('PASS cold offline opening, personal photo ranking and round trip through follow');
  assert.ok((await scan('c13')).includes('latte-leaf'));
  await page.locator('.scene-match img').first().evaluate(img=>img.decode());
  await shot(page,'matches');
  await page.locator('[data-match="latte-leaf"]').click();
  await page.locator('.detail-photo').evaluate(img=>img.decode());
  await page.locator('.ref-detail .settings').waitFor();
  await page.locator('[data-go^="follow/"]').click();
  await page.locator('canvas.still').waitFor();
  await page.reload();
  await page.locator('canvas.still').waitFor();
  await page.locator('.ghost').evaluate(img=>img.decode());
  assert.ok(await page.locator('.ghost').evaluate(img=>img.src.endsWith('/media/latte-leaf.jpg')));
  console.log('PASS reload keeps an imported original aligned with its selected built-in reference');
  assert.deepEqual(await scan('d14'),[]);
  assert.match(await page.locator('.scene-matches').innerText(),/没有足够相近/);
  await page.locator('[data-choice]').first().click();
  await page.locator('canvas.still').waitFor();
  await page.locator('[data-c=capture]').click();
  await page.locator('[data-c=save]').click();
  await page.waitForURL('**/#photo/**');
  await page.locator('.detail-photo').evaluate(img=>img.decode());
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
  console.log('PASS offline built-in match, no-match fallback, save, no external traffic');
}finally{
  await browser?.close();
  if(service.exitCode===null&&!service.killed)service.kill();
}
