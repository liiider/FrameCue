// Convert the pinned DINOv2-small safetensors checkpoint into an inference-only
// model. The client never needs to parse user-provided graphs or fetch weights
// from a third party.
import {writeFile} from 'node:fs/promises';
import {original,positions} from './vision-weights.mjs';
import {grid} from '../dist/scene-model.js';

const tensor=await original(process.argv[2]);
const output=[Buffer.from('FCD1')];
const add=values=>output.push(Buffer.from(values.buffer,values.byteOffset,values.byteLength));
function linear(name){
  const matrix=tensor(name+'.weight'),bias=tensor(name+'.bias');
  const width=bias.length,input=matrix.length/width;
  const scale=new Float32Array(width),weights=new Int8Array(matrix.length);
  for(let j=0;j<width;j++){
    let max=0;
    for(let i=0;i<input;i++)max=Math.max(max,Math.abs(matrix[j*input+i]));
    scale[j]=max/127||1;
    for(let i=0;i<input;i++)weights[i*width+j]=Math.round(matrix[j*input+i]/scale[j]);
  }
  add(bias);add(scale);add(weights);
}
function norm(name){
  add(tensor(name+'.weight'));
  add(tensor(name+'.bias'));
}
add(positions(tensor,grid));
linear('embeddings.patch_embeddings.projection');
for(let i=0;i<12;i++){
  const root='encoder.layer.'+i+'.';
  norm(root+'norm1');
  for(const name of ['query','key','value'])linear(root+'attention.attention.'+name);
  linear(root+'attention.output.dense');
  add(tensor(root+'layer_scale1.lambda1'));
  norm(root+'norm2');
  linear(root+'mlp.fc1');linear(root+'mlp.fc2');
  add(tensor(root+'layer_scale2.lambda1'));
}
norm('layernorm');
await writeFile(new URL('../dist/model/mobile.bin',import.meta.url),Buffer.concat(output));
