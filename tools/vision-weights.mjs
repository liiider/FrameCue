import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

// Only the pinned official safetensors file is accepted. Offset metadata is
// read after checking the complete file and no executable model is loaded.
const sourceHash='ae1e99fcefd534ed978cdeb8326f08030c96e28b7a81ffcbc98a857c84d14be1';
export async function original(filename){
  if(!filename)throw Error('Supply the path of the DINOv2-small model.safetensors file');
  const bytes=await readFile(filename);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),sourceHash);
  const offset=8+Number(bytes.readBigUInt64LE(0));
  const metadata=JSON.parse(bytes.subarray(8,offset).toString());
  return name=>{
    const {data_offsets:[start,end],dtype}=metadata[name];
    assert.equal(dtype,'F32');
    return new Float32Array(bytes.buffer,bytes.byteOffset+offset+start,(end-start)/4);
  };
}

function cubic(z){
  const d=Math.abs(z),a=-.75;
  return d<=1?(a+2)*d**3-(a+3)*d**2+1:d<2?a*(d**3-5*d**2+8*d-4):0;
}

// Precompute bicubic interpolation once for the fixed grid. The leading
// position belongs to the class token and is never interpolated.
export function positions(tensor,grid){
  const source=tensor('embeddings.position_embeddings'),cls=tensor('embeddings.cls_token');
  const width=cls.length;
  const output=new Float32Array((grid*grid+1)*width);
  const bound=n=>Math.min(36,Math.max(0,n));
  for(let k=0;k<width;k++)output[k]=cls[k]+source[k];
  for(let p=0;p<grid*grid;p++){
    const y=(Math.floor(p/grid)+.5)*37/grid-.5,x=(p%grid+.5)*37/grid-.5;
    for(let i=Math.floor(y)-1;i<=Math.floor(y)+2;i++){
      for(let j=Math.floor(x)-1;j<=Math.floor(x)+2;j++){
        const w=cubic(i-y)*cubic(j-x);
        const from=(bound(i)*37+bound(j)+1)*width;
        for(let k=0;k<width;k++)output[(p+1)*width+k]+=w*source[from+k];
      }
    }
  }
  return output;
}
