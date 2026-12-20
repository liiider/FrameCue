// Fixed DINOv2-small image descriptor. In the browser this runs exclusively
// in a dedicated worker. Model weights remain in the transferred byte buffer.
import {kernel} from './scene-simd.js';
export const grid=10,side=grid*14,dimensions=768;
const width=384,rows=grid*grid+1,patch=14*14*3;
const allocate=count=>new Float32Array(count);

export function readModel(bytes){
  if(bytes[0]!==70||bytes[1]!==67||bytes[2]!==68||bytes[3]!==49)throw Error('Invalid model header');
  let offset=4;
  /** @param {number} length @param {Float32ArrayConstructor|Int8ArrayConstructor} [Type] */
  function take(length,Type=Float32Array){
    const start=offset;
    offset+=length*Type.BYTES_PER_ELEMENT;
    if(offset>bytes.length)throw Error('Truncated model');
    return new Type(bytes.buffer,bytes.byteOffset+start,length);
  }
  const norm=()=>({gamma:take(width),beta:take(width)});
  const linear=(input=width,output=width)=>({
    input,output,bias:take(output),scale:take(output),weights:take(input*output,Int8Array)
  });
  const positions=take(rows*width),projection=linear(patch);
  const blocks=Array.from({length:12},()=>({
    norm1:norm(),query:linear(),key:linear(),value:linear(),project:linear(),scale1:take(width),
    norm2:norm(),up:linear(width,width*4),down:linear(width*4,width),scale2:take(width)
  }));
  const final=norm();
  if(offset!==bytes.length)throw Error('Invalid model length');
  return {positions,projection,blocks,final};
}

// SIMD uses a fixed 4 MiB scratch buffer. A platform that disallows Wasm
// keeps a portable path with the same input, coefficients and result.
function loadKernel(){
  try{
    const {memory,run}=new WebAssembly.Instance(new WebAssembly.Module(kernel)).exports;
    if(memory instanceof WebAssembly.Memory&&typeof run==='function'){
      return {heap:new Float32Array(memory.buffer),run};
    }
  }catch{return null;}
  return null;
}
let acceleration;
function project(src,{input,output,bias,scale,weights},accelerate){
  if(accelerate&&acceleration===undefined)acceleration=loadKernel();
  const offset=src.length+weights.length;
  const dest=allocate(src.length/input*output);
  if(accelerate&&acceleration&&output%16===0&&offset+dest.length<=acceleration.heap.length){
    const {heap,run}=acceleration;
    heap.set(src);heap.set(weights,src.length);heap.fill(0,offset,offset+dest.length);
    run(src.byteLength,offset*4,input*4,output*4);
    dest.set(heap.subarray(offset,offset+dest.length));
  }else{
    for(let p=0,q=0;q<dest.length;p+=input,q+=output){
      for(let i=0;i<input;i++){
        const value=src[p+i],start=i*output;
        for(let j=0;j<output;j++)dest[q+j]+=value*weights[start+j];
      }
    }
  }
  for(let i=0;i<dest.length;i+=output){
    for(let j=0;j<output;j++)dest[i+j]=dest[i+j]*scale[j]+bias[j];
  }
  return dest;
}

function normalize(src,{gamma,beta}){
  const result=allocate(src.length);
  for(let j=0;j<src.length;j+=width){
    let mean=0,squares=0;
    for(let i=0;i<width;i++)mean+=src[j+i];
    mean/=width;
    for(let i=0;i<width;i++)squares+=(src[j+i]-mean)**2;
    const inverse=1/Math.sqrt(squares/width+1e-6);
    for(let i=0;i<width;i++)result[j+i]=(src[j+i]-mean)*inverse*gamma[i]+beta[i];
  }
  return result;
}

// Six attention heads, 64 channels per head. Compute one softmax row at a
// time so that no persistent attention maps accumulate across a scan.
function attend(query,key,value){
  const result=allocate(query.length),scores=allocate(rows);
  for(let h=0;h<width;h+=64){
    for(let i=0;i<rows;i++){
      const from=i*width+h;
      let peak=-Infinity;
      for(let j=0;j<rows;j++){
        const to=j*width+h;
        let dot=0;
        for(let c=0;c<64;c++)dot+=query[from+c]*key[to+c];
        scores[j]=dot/8;
        peak=Math.max(peak,scores[j]);
      }
      let sum=0;
      for(let j=0;j<rows;j++){
        scores[j]=Math.exp(scores[j]-peak);
        sum+=scores[j];
      }
      for(let j=0;j<rows;j++){
        const probability=scores[j]/sum,to=j*width+h;
        for(let c=0;c<64;c++)result[from+c]+=probability*value[to+c];
      }
    }
  }
  return result;
}

export function patches(rgba){
  if(rgba.length!==side*side*4)throw Error('Invalid scene dimensions');
  const input=allocate(grid*grid*patch);
  const mean=[.485,.456,.406],std=[.229,.224,.225];
  for(let y=0;y<side;y++)for(let x=0;x<side;x++){
    const tile=Math.floor(y/14)*grid+Math.floor(x/14),pixel=(y%14)*14+x%14;
    for(let c=0;c<3;c++)input[tile*patch+c*196+pixel]=(rgba[(y*side+x)*4+c]/255-mean[c])/std[c];
  }
  return input;
}

export function descriptor(tokens){
  const global=tokens.subarray(0,width),pool=allocate(width);
  for(let j=width;j<tokens.length;j++)pool[j%width]+=tokens[j];
  const unit=(vector,weight)=>{
    const scale=weight*4096/(Math.hypot(...vector)||1);
    return Array.from(vector,x=>Math.round(x*scale));
  };
  return [...unit(global,1),...unit(pool,.75)];
}

export function embed(model,rgba,accelerate=true){
  const dense=(src,layer)=>project(src,layer,accelerate);
  const image=dense(patches(rgba),model.projection);
  const tokens=model.positions.slice();
  for(let i=0;i<image.length;i++)tokens[width+i]+=image[i];
  for(const layer of model.blocks){
    const z=normalize(tokens,layer.norm1);
    const attended=attend(dense(z,layer.query),dense(z,layer.key),dense(z,layer.value));
    const out=dense(attended,layer.project);
    for(let i=0;i<tokens.length;i++)tokens[i]+=layer.scale1[i%width]*out[i];
    const hidden=dense(normalize(tokens,layer.norm2),layer.up);
    for(let j=0;j<hidden.length;j++){
      const x=hidden[j];
      hidden[j]=.5*x*(1+Math.tanh(.7978845608*(x+.044715*x*x*x)));
    }
    const update=dense(hidden,layer.down);
    for(let i=0;i<tokens.length;i++)tokens[i]+=layer.scale2[i%width]*update[i];
  }
  return descriptor(normalize(tokens,model.final));
}
