import {metadata,stride,vectorLength} from '../dist/gallery-codec.js';

// Fixed-width visual features follow the JSON records, aligned to 4 bytes.
// Catalog files are served separately from the release and never executed.
export function packBatch(rows){
 const text=new TextEncoder().encode(JSON.stringify(rows.map(metadata)));
 const offset=8+Math.ceil(text.length/4)*4;
 const bytes=new ArrayBuffer(offset+rows.length*stride);
 const view=new DataView(bytes);
 view.setUint32(0,0x46434731);
 view.setUint32(4,text.length,true);
 new Uint8Array(bytes,8,text.length).set(text);
 rows.forEach(({vector,layout},i)=>{
   if(vector.length!==vectorLength||!vector.every(v=>Number.isInteger(v)&&Math.abs(v)<32768))throw Error('Invalid vector');
   const start=offset+i*stride;
   new Int16Array(bytes,start,vectorLength).set(vector);
   new Float32Array(bytes,start+vectorLength*2,47).set([...layout.light,...layout.edges,...layout.tones]);
 });
 return bytes;
}
