import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {references} from '../dist/references.js';
import {interleave,sequence} from '../dist/gallery-view.js';
import {layoutSignature,makeRanking,rankPrepared} from '../dist/layout-match.js';
import {reviewGate} from '../tools/catalog-publish.mjs';
import * as publisher from '../tools/catalog-publish.mjs';

test('a new gallery page represents different categories before repeating one',()=>{
 const ref=(id,weight,category,topic=id)=>({id,weight,category,topic});
 const input=[ref('a',99,'水岸'),ref('b',98,'山林'),ref('c',97,'水岸'),ref('d',96,'山林'),
  ref('e',93,'餐桌'),ref('f',86,'夜景'),ref('g',98,'水岸','a')];
 const result=sequence(input);
 assert.equal(result[0].id,'a');
 assert.equal(new Set(result.slice(0,4).map(x=>x.category)).size,4);
 assert.deepEqual(result.map(x=>x.id).sort(),input.map(x=>x.id));
 assert.ok(result.findIndex(x=>x.id==='g')>=5);
 assert.deepEqual(sequence(input.toReversed()),result);
 const joined=interleave([ref('starter',100,'水岸')],input);
 assert.notEqual(joined[0].category,joined[1].category);
 assert.equal(new Set(joined.map(x=>x.id)).size,8);
});

test('starter photos participate in subject filtering offline and online',()=>{
 assert.ok(references.every(r=>r.subject?.trim()),'missing subject');
 assert.equal(references.find(r=>r.id==='sunset-pier').subject,'栈桥');
 if(references.length>6)assert.equal(references.find(r=>r.id==='fall-arc').subject,'瀑布');
});

test('a subject page separates close-in-rank frames by author and composition',()=>{
 const input=['center','center','space','leading','center','frame'].map((guide,i)=>({
   id:String(i),guide,weight:100-i,author:i<2?'same':'artist'+i,topic:'coffee',category:'餐桌'
 }));
 const list=sequence(input);
 assert.equal(list[0].id,'0');
 assert.notEqual(list[1].author,'same');
 assert.notEqual(list[1].guide,'center');
 assert.equal(new Set(list.map(r=>r.id)).size,input.length);
 assert.deepEqual(sequence(input.toReversed()),list);
});

const plain=layoutSignature(new Uint8Array(48*48*4).fill(128),48,48);
const sample=(id,f)=>({id,vector:[f,Math.sqrt(1-f*f)],ratio:1,layout:plain,remote:true,guide:'center'});
const query=sample('query',1);
const run=items=>rankPrepared(query,makeRanking(items,new Float32Array([0,0])),{diverse:true});
test('identical background and crop alone cannot promote an unrelated subject in an extended collection',()=>{
 assert.deepEqual(run([sample('irrelevant',.265)]),[]);
 const single=sample('strong',.48);
 const weak={...sample('weak',.265),vector:[.265,-Math.sqrt(1-.265**2)],guide:'leading'};
 assert.deepEqual(run([weak,single]).map(h=>h.ref.id),['strong']);
});

test('in a large pool independent examples of one subject can settle a visual tie',()=>{
 const candidate=(id,f,subject,k)=>{
   const vector=Array(8).fill(0);
   vector[0]=f;vector[k]=Math.sqrt(1-f*f);
   return {...sample(id,f),subject,vector,author:id};
 };
 const seed=candidate('query',1,'',1);
 const filler=Array.from({length:300},(_,i)=>candidate('low'+i,.12,'other',1));
 const choose=items=>rankPrepared(seed,makeRanking([...items,...filler],new Float32Array(8)),{diverse:true});
 const weak=candidate('colour',.365,'store',1);
 assert.deepEqual(choose([weak]),[]);
 const close=[candidate('a',.36,'cup',2),candidate('b',.355,'cup',3),candidate('c',.35,'cup',4)];
 assert.equal(choose([weak,...close])[0]?.ref.subject,'cup');
 const clear=candidate('strong',.76,'store',1);
 assert.equal(choose([clear,...close])[0]?.ref.id,'strong');
});

test('the publisher rejects missing quality evidence, stale reviews, and near-identical frames',async()=>{
 const base=JSON.parse(await readFile(new URL('../dist/scene-index.json',import.meta.url)));
 const {hash,width,height,vector,layout}=base.photos['sunset-pier'];
 const item={id:'wc-12',review:'approved',hash,width,height,topic:'alley',subject:'小巷',clue:'站在巷口',settings:{approach:'让出尽头'}};
 const quality={contrast:20,bright:.01,dark:.12,detail:10};
 const measures={features:{hash,width,height,quality,layout,vector}};
 assert.equal(reviewGate(item,measures).id,item.id);
 for(const q of [{},null,{...quality,contrast:0},{...quality,bright:1},{...quality,detail:NaN}]){
   assert.throws(()=>reviewGate(item,{features:{...measures.features,quality:q}}));
 }
 for(const invalid of [{review:'pending'},{hash:'1'.repeat(64)},{width:1},{topic:null}]){
   assert.throws(()=>reviewGate({...item,...invalid},measures));
 }
 const saved={id:'a',vector,layout};
 const copy={id:'b',vector:vector.map((x,i)=>x+i%3-1),layout};
 const separate={id:'c',...base.photos['winter-forest']};
 assert.throws(()=>publisher.checkDistinct([saved,copy]),/Near-duplicate/);
 assert.doesNotThrow(()=>publisher.checkDistinct([saved,separate]));
 const nearby=publisher.similarityCheck([saved,separate]);
 assert.deepEqual(nearby(copy).map(x=>x.id),['a']);
 const sameScene={...copy,vector:vector.map(x=>x*2)};
 assert.deepEqual(nearby(sameScene).map(x=>x.id),['a']);
 assert.deepEqual(nearby({...separate,id:'d'}).map(x=>x.id),['c']);
});
