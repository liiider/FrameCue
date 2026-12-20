// Independent float32 reference for the local quantized projection kernels,
// multi-head attention and activation functions. This runs only in development.
import * as tf from '@tensorflow/tfjs';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {original,positions} from './vision-weights.mjs';
import {embed,readModel,side,grid,patches,descriptor} from '../dist/scene-model.js';
import {cosine} from '../dist/layout-match.js';
import {sample} from './photo-features.mjs';

const tensor=await original(process.argv[2]),rows=grid*grid+1;
function dense(x,name){
  const bias=tensor(name+'.bias'),weights=tensor(name+'.weight');
  const w=tf.tensor2d(weights,[bias.length,weights.length/bias.length]);
  return tf.matMul(x,w,false,true).add(tf.tensor1d(bias));
}
function norm(x,name){
  const {mean,variance}=tf.moments(x,1,true);
  return x.sub(mean).div(variance.add(1e-6).sqrt())
    .mul(tf.tensor1d(tensor(name+'.weight'))).add(tf.tensor1d(tensor(name+'.bias')));
}
function predict(pixels){
  const input=tf.tensor2d(patches(pixels),[rows-1,588]);
  const tiles=dense(input,'embeddings.patch_embeddings.projection');
  let x=tf.concat([tf.zeros([1,384]),tiles]).add(tf.tensor2d(positions(tensor,grid),[rows,384]));
  for(let i=0;i<12;i++){
    const prefix='encoder.layer.'+i+'.';
    const z=norm(x,prefix+'norm1');
    const heads=name=>dense(z,prefix+'attention.attention.'+name).reshape([rows,6,64]).transpose([1,0,2]);
    const weights=tf.softmax(tf.matMul(heads('query'),heads('key'),false,true).div(8));
    const result=tf.matMul(weights,heads('value')).transpose([1,0,2]).reshape([rows,384]);
    x=x.add(dense(result,prefix+'attention.output.dense').mul(tf.tensor1d(tensor(prefix+'layer_scale1.lambda1'))));
    const hidden=dense(norm(x,prefix+'norm2'),prefix+'mlp.fc1');
    const gelu=hidden.mul(.5).mul(tf.erf(hidden.div(Math.SQRT2)).add(1));
    x=x.add(dense(gelu,prefix+'mlp.fc2').mul(tf.tensor1d(tensor(prefix+'layer_scale2.lambda1'))));
  }
  return descriptor(norm(x,'layernorm').dataSync());
}
const model=readModel(await readFile(new URL('../dist/model/mobile.bin',import.meta.url)));
const probes=new Map([
  ['texture',Uint8Array.from({length:side*side*4},(_,i)=>(i*7+Math.floor(i/361)*19)%256)],
  ['gray',new Uint8Array(side*side*4).fill(112)]
]);
for(const name of ['ice','latte-leaf','pink-canopy','hat-portrait','narrow-lane']){
  probes.set(name,sample(await readFile(new URL('../dist/media/'+name+'.jpg',import.meta.url))).rgba);
}
let pass=true;
for(const [name,pixels] of probes){
  const expected=tf.tidy(()=>predict(pixels)),actual=embed(model,pixels);
  const similarity=cosine(expected,actual);
  console.log(name,'embedding cosine agreement with float32',similarity);
  if(similarity<=.99)pass=false;
}
assert.ok(pass,'Unexpected descriptor drift in the local encoder');
