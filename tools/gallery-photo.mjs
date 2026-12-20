import {createHash} from 'node:crypto';
import jpeg from 'jpeg-js';
import {downsample} from './photo-features.mjs';
import {embed,side} from '../dist/scene-model.js';
import {layoutSignature} from '../dist/layout-match.js';

export const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const rounded=value=>Number(value.toFixed(4));

// Measurements flag technical defects for review. A bright snowfield or a
// dark night scene should not be rejected just for its average luminance.
function quality(rgba){
 const n=side*side,values=new Float32Array(n);
 let bright=0,dark=0,sum=0,squared=0,chroma=0,warmth=0;
 for(let k=0;k<n;k++){
   const i=k*4,r=rgba[i],g=rgba[i+1],b=rgba[i+2];
   const y=.2126*r+.7152*g+.0722*b;
   values[k]=y;
   sum+=y;squared+=y*y;
   bright+=Number(y>=250);dark+=Number(y<=5);
   chroma+=Math.max(r,g,b)-Math.min(r,g,b);
   warmth+=r-b;
 }
 const mean=sum/n;
 let detail=0,mass=0,xMoment=0,yMoment=0,center=0,vertical=0,horizontal=0,left=0,right=0;
 for(let y=1;y<side-1;y++)for(let x=1;x<side-1;x++){
   const k=y*side+x;
   const dx=Math.abs(values[k+1]-values[k-1]),dy=Math.abs(values[k+side]-values[k-side]);
   const edge=Math.sqrt(dx*dx+dy*dy);
   const weight=edge*edge;
   detail+=edge;mass+=weight;
   xMoment+=weight*x/side;yMoment+=weight*y/side;
   if(Math.abs(x-side/2)<side/4&&Math.abs(y-side/2)<side/4)center+=weight;
   vertical+=dx;horizontal+=dy;
   if(x<side/2)left+=weight;else right+=weight;
 }
 const result={luminance:mean,contrast:Math.sqrt(Math.max(0,squared/n-mean*mean)),bright:bright/n,dark:dark/n,
   color:chroma/n,warmth:warmth/n,detail:detail/n,center:center/(mass||1),x:xMoment/(mass||1),y:yMoment/(mass||1),
   balance:1-Math.abs(left-right)/(mass||1),vertical:vertical/(horizontal+vertical||1)};
 return Object.fromEntries(Object.entries(result).map(([k,v])=>[k,rounded(v)]));
}

export function examine(model,bytes){
 if(bytes.byteLength<8000||bytes.byteLength>1600000||bytes[0]!==255||bytes[1]!==216)throw Error('Invalid JPEG');
 const photo=jpeg.decode(bytes,{useTArray:true,maxResolutionInMP:5,maxMemoryUsageInMB:96,tolerantDecoding:false});
 const {width,height}=photo;
 if(width<480||height<360||width>2400||height>2400||width/height<.5||width/height>2.1)throw Error('Photo dimensions outside range');
 const w=Math.min(360,Math.round(520*width/height)),h=Math.round(w*height/width);
 const preview=jpeg.encode({data:downsample(photo,w,h),width:w,height:h},74).data;
 const pixels=downsample(photo,side,side);
 const features={width,height,size:bytes.length,hash:hash(bytes),thumbHash:hash(preview),thumbSize:preview.length,
   quality:quality(pixels),layout:layoutSignature(pixels,side,side),vector:embed(model,pixels)};
 return {preview,features};
}
