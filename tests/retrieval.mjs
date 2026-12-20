import {readFile} from 'node:fs/promises';
import {measure} from './field-retrieval.mjs';
import assert from 'node:assert/strict';
import {features} from '../tools/photo-features.mjs';
import {readModel} from '../dist/scene-model.js';
import {references} from '../dist/references.js';
import {rankReferences,galleryMean} from '../dist/layout-match.js';

const read=path=>readFile(new URL(path,import.meta.url));
const model=readModel(await read('../dist/model/mobile.bin'));
const index=JSON.parse(await read('../dist/scene-index.json'));
const entries=references.map(ref=>({...ref,...index.photos[ref.id]}));
const mean=galleryMean(entries);
await measure(async(item,bytes)=>{
  assert.ok(!entries.some(ref=>ref.source===item.source),'Evaluation image cannot be in gallery');
  const data=features(model,bytes);
  const result=rankReferences({...data,ratio:data.width/data.height},entries,mean);
  return result.map(hit=>hit.ref.id);
});
