import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';

const fixtures=new URL('reference-scenes/',import.meta.url);
export const cases=JSON.parse(await readFile(new URL('credits.json',fixtures)));
// This second group had previously been inspected in an exploratory run.
// The field set was used for model selection. Only acceptance.json was
// withheld from selection and tuning for version 0.3.
const regression=JSON.parse(await readFile(new URL('holdout.json',fixtures)));
const field=JSON.parse(await readFile(new URL('field.json',fixtures)));
const acceptance=JSON.parse(await readFile(new URL('acceptance.json',fixtures)));
// Keep the original 57-photo judgements intact and report their score
// separately. Added references cover the same predefined subject groups.
const extra={
  'fall-height':['b0','b3','b16','b17'],'fall-arc':['b0','b3','b16','b17'],
  'ice-peak':['b11','b13'],'lonely-summit':['b8','b10','b11','b13','b14'],
  'train-hall':['d3','d17'],'long-colonnade':['d11']
};

export async function measure(retrieve,samples=cases){
  const elapsed=[];
  let positive=0,first=0,hits=0,original=0,declines=0,correctReject=0;
  for(const item of samples){
    const bytes=await readFile(new URL(item.file,fixtures));
    const start=performance.now();
    const ids=await retrieve(item,bytes);
    elapsed.push(Math.round(performance.now()-start));
    const found=ids.findIndex(id=>item.expected.includes(id)||extra[id]?.includes(item.file.slice(0,-4)));
    if(item.expected.length){
      positive++;
      if(ids.some(id=>item.expected.includes(id)))original++;
      if(found===0)first++;
      if(found>=0)hits++;
      if(!ids.length)declines++;
    }else if(!ids.length)correctReject++;
    console.log(item.file,item.expected.length?found>=0?'HIT':'MISS':ids.length?'FALSE':'REJECT',ids.join(' '));
  }
  elapsed.sort((a,b)=>a-b);
  const name=samples===cases?'calibration':samples===field?'field':samples===acceptance?'acceptance':'regression';
  console.log({sample:name,positive,first,hits,original,declines,
    negative:samples.length-positive,correctReject,p50ms:elapsed[Math.floor(elapsed.length/2)],p95ms:elapsed[Math.ceil(elapsed.length*.95)-1]});
  if(samples===acceptance){
    assert.ok(first>=20&&hits>=24,'Acceptance retrieval fell below the 0.3 baseline');
    assert.ok(correctReject>=11,'Acceptance no-match regression');
    return;
  }
  if(samples===field){
    assert.ok(hits/positive>=.60&&first/positive>=.38,'Field retrieval regression');
    assert.ok(correctReject>=12,'Field no-match regression');
    return;
  }
  if(samples===regression){
    assert.ok(hits/positive>=.67&&first/positive>=.55,'Secondary gallery regression');
    assert.ok(correctReject>=3,'Secondary no-match regression');
    return;
  }
  assert.ok(hits/positive>=.75,'Reference retrieval regression');
  assert.ok(first/positive>=.60,'Top result regression');
  assert.ok(correctReject/(cases.length-positive)>=.8,'Unrelated image rejection regression');
}

export async function measureInBrowser(page,origin){
  const retrieve=async(item,buffer)=>{
    await page.goto(origin+'/#home');
    await page.locator('.hero-photo').waitFor();
    await page.locator('#image-pick').setInputFiles({name:item.file,mimeType:'image/jpeg',buffer});
    await page.waitForFunction(()=>document.querySelector('.scene-matches[aria-busy=false]'));
    assert.equal(await page.locator('[data-c=retry-matches]').count(),0);
    return page.locator('[data-match]').evaluateAll(nodes=>nodes.map(n=>n.dataset.match));
  };
  if(process.argv.includes('--benchmark'))await measure(retrieve);
  if(process.argv.includes('--regression'))await measure(retrieve,regression);
  if(process.argv.includes('--field'))await measure(retrieve,field);
  if(process.argv.includes('--acceptance'))await measure(retrieve,acceptance);
}
