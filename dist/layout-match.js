import {references} from './references.js';
import {decode} from './imaging.js';

// Each cell records relative luminance and edge density. Both signatures ignore
// absolute exposure so a change in the weather does not dominate the layout.
export function layoutSignature(rgba,width,height) {
  const cells=16;
  const light=new Float64Array(cells),edges=new Float64Array(cells),counts=new Uint32Array(cells);
  const gray=new Float64Array(width*height);
  for(let i=0;i<gray.length;i++)gray[i]=.2126*rgba[4*i]+.7152*rgba[4*i+1]+.0722*rgba[4*i+2];
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
    const cell=Math.floor(4*y/height)*4+Math.floor(4*x/width),i=y*width+x;
    counts[cell]++;
    light[cell]+=gray[i];
    edges[cell]+=Math.abs(gray[i+1]-gray[i-1])+Math.abs(gray[i+width]-gray[i-width]);
  }
  const normalize=values=>{
    const means=Array.from(values,(v,i)=>v/Math.max(1,counts[i]));
    const mean=means.reduce((a,b)=>a+b,0)/cells;
    const scale=Math.max(12,Math.sqrt(means.reduce((a,v)=>a+(v-mean)**2,0)/cells));
    return means.map(v=>(v-mean)/scale);
  };
  return {light:normalize(light),edges:normalize(edges)};
}
export function layoutDistance(a,b) {
  const difference=(x,y)=>x.reduce((sum,v,i)=>sum+Math.abs(v-y[i]),0)/x.length;
  return .45*difference(a.light,b.light)+.55*difference(a.edges,b.edges);
}
async function describe(src){
  const image=await decode(src),c=document.createElement('canvas');c.width=40;c.height=40;
  const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0,40,40);
  return layoutSignature(ctx.getImageData(0,0,40,40).data,40,40);
}
let catalog;
export async function matchLayout(candidate){
  if(!candidate?.src)return null;
  if(!catalog)catalog=Promise.all(references.map(async ref=>{
    try{return {ref,signature:await describe(ref.src)};}catch{return null;}
  })).then(items=>{const decoded=items.filter(Boolean);if(decoded.length<references.length)catalog=null;return decoded;});
  try{
    const [sample,entries]=await Promise.all([describe(candidate.src),catalog]);
    let distance=Infinity,choice=null;
    for(const {ref,signature} of entries){
      const score=layoutDistance(sample,signature)+.15*Math.abs(Math.log(candidate.ratio/ref.ratio))+(candidate.guide===ref.guide?0:.08);
      if(score<distance){distance=score;choice=ref;}
    }
    return choice;
  }catch{return null;}
}
