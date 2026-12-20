import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {references} from '../dist/references.js';

const fixture=name=>readFile(new URL('reference-scenes/'+name,import.meta.url));
const subjects=JSON.parse(await fixture('hybrid-expectations.json'));

// The original 0.3 acceptances name individual starter photos. For a growing
// library, judge new references by a separate, fixed list of relevant topics.
// This measures scene coverage, not the artistic quality of the top choice.
export async function checkRetrieval(page,origin,rows,{daily=false,engine}={}){
 const cases=JSON.parse(await fixture(daily?'daily.json':'acceptance.json'));
 const byId=new Map([...references,...rows].map(r=>[r.id,r]));
 const sources=new Set([...byId.values()].map(r=>r.source));
 const elapsed=[],traces=[];
 let positives=0,first=0,hits=0,declined=0,rejected=0,relevant=0,total=0;
 for(const item of cases){
   assert.ok(!sources.has(item.source),'Evaluation image in gallery');
   const accepted=daily?item.expected:subjects[item.file.slice(0,-4)]||[];
   assert.equal(accepted.length>0,item.expected.length>0,item.file);
   await page.goto(origin+'/#home');
   await page.locator('.hero-photo').waitFor();
   const buffer=await fixture(item.file),start=performance.now();
   await page.locator('#image-pick').setInputFiles({name:item.file,mimeType:'image/jpeg',buffer});
   await page.locator('.scene-matches[aria-busy=false]').first().waitFor();
   elapsed.push(Math.round(performance.now()-start));
   assert.equal(await page.locator('[data-c=retry-matches]').count(),0);
   const results=await page.locator('[data-match]').evaluateAll(nodes=>nodes.map(n=>n.dataset.match));
   assert.ok(results.length<=3&&results.every(id=>byId.has(id)));
   const valid=results.map(id=>daily?accepted.includes(byId.get(id).subject):
     item.expected.includes(id)||accepted.includes(byId.get(id).topic));
   traces.push({file:item.file,ms:elapsed.at(-1),expected:item.expected,accepted,
     results:results.map((id,i)=>({id,subject:byId.get(id).subject,title:byId.get(id).title,hit:valid[i]}))});
   if(engine&&process.env.FRAMECUE_SCREENSHOTS&&['qatown6.jpg','qalife3.jpg','daily038.jpg'].includes(item.file)&&results.length){
     const path=join(process.env.FRAMECUE_SCREENSHOTS,engine+'-field-'+item.file.slice(0,-4));
     await page.locator('.scene-match img').evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
     await page.locator('.scene-matches').first().scrollIntoViewIfNeeded();
     await page.screenshot({path:path+'.png',animations:'disabled'});
     await page.locator('[data-match]').first().click();
     await page.locator('.detail-photo').evaluate(img=>img.decode());
     await page.screenshot({path:path+'-detail.png',animations:'disabled'});
   }
   if(item.expected.length){
     positives++;
     first+=Number(!!valid[0]);
     hits+=Number(valid.includes(true));
     declined+=Number(!results.length);
   }else if(!results.length)rejected++;
   relevant+=valid.filter(Boolean).length;
   total+=results.length;
   console.log(item.file,item.expected.length?valid.includes(true)?'HIT':'MISS':results.length?'FALSE':'REJECT',
     ...results.map((id,i)=>(valid[i]?'+':'-')+(byId.get(id).topic||id)+'/'+byId.get(id).title));
 }
 elapsed.sort((a,b)=>a-b);
 const report={size:byId.size,positives,first,hits,declined,negative:cases.length-positives,rejected,relevant,total,
   p50ms:elapsed[Math.floor(elapsed.length/2)],p95ms:elapsed[Math.ceil(elapsed.length*.95)-1]};
 console.log(daily?'Everyday benchmark':'Hybrid benchmark',JSON.stringify(report));
 if(engine&&process.env.FRAMECUE_SCREENSHOTS){
   const filename=engine+(daily?'-daily':'-acceptance')+'-'+byId.size+'.json';
   await writeFile(join(process.env.FRAMECUE_SCREENSHOTS,filename),JSON.stringify({report,traces},null,2)+'\n');
 }
 if(daily){
   assert.equal(positives,66);
   assert.equal(report.negative,8);
   assert.ok(first>=43&&hits>=52,'Everyday retrieval regression');
   assert.ok(rejected>=6,'Too many unrelated everyday recommendations');
 }else{
   assert.ok(first>=21&&hits>=24,'Hybrid retrieval regression');
   assert.ok(rejected>=11,'Too many unrelated recommendations');
 }
 return report;
}
