// Review visual collisions as well as exact bytes and source URLs. A new
// edition must not quietly include a resized copy of a benchmark input.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {references} from '../dist/references.js';
import {readModel} from '../dist/scene-model.js';
import {features} from './photo-features.mjs';
import {hash} from './gallery-photo.mjs';
import {readGallery,similarityCheck} from './catalog-publish.mjs';
import {fileURLToPath} from 'node:url';

const read=name=>readFile(new URL('../'+name,import.meta.url));
const fixtures='tests/reference-scenes/';
const index=JSON.parse(await read('dist/scene-index.json'));
const bytes=await read('dist/model/mobile.bin');
assert.equal(index.model,hash(bytes));
const model=readModel(bytes);
const {rows}=await readGallery(fileURLToPath(new URL('../dist/catalog',import.meta.url)),index.model);
const gallery=[...references.map(r=>({...r,...index.photos[r.id]})),...rows];
const nearby=similarityCheck(gallery);
const hashes=new Set(gallery.map(r=>r.hash)),sources=new Set(gallery.map(r=>r.source));
const names=new Set(),flagged=[];
// Visually checked pair: different people, boards, authors and waves breaking
// in opposite directions. The decision is invalidated if either file changes.
const reviewed=new Map([[
 '8bac7da89b008a953602cfd5c14a76e512b4bbd2288d856895df9e518577240a',
 '8910a31663481852740fa879a749829b645dcc4c05e25c851950ec22ba356d75'
]]);

for(const group of ['credits','holdout','field','acceptance','daily']){
 const records=JSON.parse(await read(fixtures+group+'.json'));
 for(const {file,source} of records){
   assert.match(file,/^[a-z0-9-]+\.jpg$/i);
   const input=await read(fixtures+file),digest=hash(input);
   assert.ok(!names.has(file)&&!hashes.has(digest)&&source&&!sources.has(source),'Repeated sample '+file);
   names.add(file);hashes.add(digest);sources.add(source);
   for(const match of nearby({id:file,...features(model,input)})){
     if(reviewed.get(digest)===match.hash)console.log('Reviewed independent photos',file,match.id);
     else flagged.push([file,match.id]);
   }
 }
 console.log(group,records.length);
}
assert.deepEqual(flagged,[],'Review possible evaluation photos in the gallery: '+JSON.stringify(flagged));
console.log('Checked',names.size,'test photos against',gallery.length,'references');
