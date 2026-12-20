import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';

// A broken gallery asset must not take the entire PWA offline.
export async function checkRecovery(browser,origin){
  const ctx=await browser.newContext({viewport:{width:320,height:568},isMobile:true});
  let fail=true;
  // Route at the HTTP server, including the worker's own background requests.
  const proxy=createServer(async(req,res)=>{
    if(fail&&req.url==='/model/mobile.bin'){
      res.writeHead(200,{'Content-Type':'application/octet-stream'}).end('truncated');
      return;
    }
    if(fail&&req.url==='/media/roof-alley.jpg'){
      res.writeHead(503).end('temporarily unavailable');
      return;
    }
    const response=await fetch(origin+req.url);
    res.writeHead(response.status,{'Content-Type':response.headers.get('content-type')||'application/octet-stream'});
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  proxy.listen(0,'127.0.0.1');
  await once(proxy,'listening');
  const url='http://127.0.0.1:'+proxy.address().port;
  try{
    const page=await ctx.newPage();
    page.setDefaultTimeout(16000);
    await page.goto(url+'/#help');
    await page.waitForFunction(()=>document.querySelector('[data-cache-status]')?.textContent.includes('部分内容'));
    assert.equal(await page.evaluate(()=>caches.match('/model/mobile.bin').then(Boolean)),false);
    await page.goto(url+'/#home');
    await page.locator('#image-pick').setInputFiles('tests/reference-scenes/c13.jpg');
    await page.locator('[data-c=retry-matches]').waitFor();
    assert.ok(await page.locator('[data-choice]').isEnabled());
    await page.goto(url+'/#refs');
    await page.locator('.reference-card .image-unavailable').first().click();
    const retry=page.locator('button.image-unavailable');
    await retry.waitFor();
    const follow=page.locator('[data-go^="follow/"]');
    assert.ok(await follow.isDisabled());
    fail=false;
    await retry.click();
    await page.locator('.detail-photo').evaluate(img=>img.decode());
    assert.ok(await follow.isEnabled());
    await page.goto(url+'/#help');
    await page.waitForFunction(()=>document.querySelector('[data-cache-status]')?.textContent.includes('已就绪'));
    assert.equal(await page.evaluate(()=>caches.match('/model/mobile.bin').then(Boolean)),true);
    console.log('PASS partial install, corrupt model rejection, missing-photo recovery, cache repair');
  }finally{proxy.close();await ctx.close();}

  const offlineModel=await browser.newContext({serviceWorkers:'block'});
  try{
    const page=await offlineModel.newPage();
    await page.route('**/model/mobile.bin',route=>route.fulfill({status:503,body:''}));
    await page.goto(origin);
    await page.locator('#image-pick').setInputFiles('tests/reference-scenes/c13.jpg');
    await page.locator('[data-c=retry-matches]').waitFor();
    assert.ok(await page.locator('[data-choice]').isEnabled());
    await page.unroute('**/model/mobile.bin');
    let transfers=0;
    page.on('request',r=>{if(r.url().endsWith('/model/mobile.bin'))transfers++;});
    await page.locator('[data-c=retry-matches]').click();
    await page.locator('[data-match=latte-leaf]').waitFor();
    await page.goto(origin+'/#home');
    await page.locator('#image-pick').setInputFiles('tests/reference-scenes/c3.jpg');
    await page.locator('[data-match=noodle-bowl]').waitFor();
    assert.equal(transfers,1);
    console.log('PASS model failure keeps photo editable, retry restores matches and reuses weights');
  }finally{await offlineModel.close();}
}
