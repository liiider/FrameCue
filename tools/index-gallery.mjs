import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {references} from '../dist/references.js';
import {readModel} from '../dist/scene-model.js';
import {features} from './photo-features.mjs';

const dist=new URL('../dist/',import.meta.url);
const hash=data=>createHash('sha256').update(data).digest('hex');
const bytes=await readFile(new URL('model/mobile.bin',dist));
const model=readModel(bytes),index={model:hash(bytes),photos:{}};
for(const ref of references){
  const input=await readFile(new URL(ref.src.slice(1),dist));
  index.photos[ref.id]={hash:hash(input),...features(model,input)};
}
await writeFile(new URL('scene-index.json',dist),JSON.stringify(index,(_,n)=>typeof n==='number'?Number(n.toFixed(5)):n)+'\n');
console.log('Indexed',references.length,'references');
