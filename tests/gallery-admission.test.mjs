import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {references} from '../dist/references.js';
import {reviewGate} from '../tools/catalog-publish.mjs';
import {submission,draftPhoto,reviewPage} from '../tools/gallery-review.mjs';

const {photos}=JSON.parse(await readFile(new URL('../dist/scene-index.json',import.meta.url)));
const ref=references.find(r=>r.id==='sunset-pier');
const entry={...ref,id:'wc-12',author:'王 <img src=x onerror="x">',review:'approved',weight:100,
 source:'https://commons.wikimedia.org/wiki/File:Fixture.jpg',originalTitle:'Fixture'};
const features={...photos[ref.id],quality:{contrast:42,bright:.03,dark:.05,detail:12}};
const archive=[{...photos['winter-forest'],id:'forest'}];

test('admission keeps only safe attribution and never copies incoming approval or rank',()=>{
 const input=submission(entry);
 assert.equal(input.author,entry.author);
 for(const name of ['weight','review','src','guide'])assert.ok(!(name in input));
 for(const bad of [{id:'../media/x'},{id:[]},{source:'javascript:alert(1)'},{licenseUrl:'https://wrong.test/'},
   {license:'CC BY-NC 4.0'},{author:' '}])assert.throws(()=>submission({...entry,...bad}));
 const draft=draftPhoto(entry,features,new Set(),archive);
 assert.equal(draft.review,'pending');
 assert.equal(draft.hash,features.hash);
 assert.equal(draft.weight,60);
 assert.throws(()=>reviewGate(draft,{features}),/Unapproved/);
 assert.throws(()=>reviewGate({...draft,review:'approved'},{features}),/Missing editorial/);
});

test('re-encodes, previously used sources, technically weak and evaluation photos do not get drafts',()=>{
 for(const denied of [entry.source,entry.id,features.hash])assert.throws(()=>draftPhoto(entry,features,new Set([denied]),archive));
 assert.throws(()=>draftPhoto(entry,features,new Set(),[{...features,id:'other'}]),/Near-duplicate/);
 assert.throws(()=>draftPhoto(entry,{...features,quality:{...features.quality,dark:.98}},new Set(),archive),/Technical/);
});

test('review contact sheet escapes all third-party content and has no executable code',()=>{
 const html=reviewPage([{input:submission(entry),quality:features.quality,reason:''},{reason:'<script>alert(1)</script>'}]);
 assert.match(html,/&lt;img/);
 assert.match(html,/&lt;script/);
 assert.doesNotMatch(html,/<script|<img src=x/i);
 assert.match(html,/jpeg\/12.jpg/);
});
