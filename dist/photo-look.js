import {cover,decode,jpeg} from './imaging.js';
export const looks=[
 {id:'original',name:'原片',contrast:1,saturation:1,warmth:0},
 {id:'warm',name:'暖调',contrast:.96,saturation:.90,warmth:10},
 {id:'cool',name:'冷调',contrast:1.06,saturation:.86,warmth:-8},
 {id:'mono',name:'黑白',contrast:1.14,saturation:0,warmth:0}
];
export function applyLook(pixels,look){
 if(look.id==='original')return pixels;
 for(let i=0;i<pixels.length;i+=4){
   const y=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
   for(let c=0;c<3;c++){
     const adjusted=y+(pixels[i+c]-y)*look.saturation;
     pixels[i+c]=128+(adjusted-128)*look.contrast+(c===0?look.warmth:c===2?-look.warmth:0);
   }
 }
 return pixels;
}
export function lookFilterMatrix(look){
 const luma=[.2126,.7152,.0722], rows=[];
 for(let channel=0;channel<3;channel++){
   const mix=luma.map((weight,i)=>look.contrast*((1-look.saturation)*weight+(i===channel?look.saturation:0)));
   const shift=[look.warmth,0,-look.warmth][channel];
   rows.push(...mix,0,(128*(1-look.contrast)+shift)/255);
 }
 return [...rows,0,0,0,1,0].join(' ');
}
export async function renderLook(image,look,limit){
 const width=image.naturalWidth||image.width,height=image.naturalHeight||image.height;
 const surface=cover(image,width/height,limit);
 const ctx=surface.getContext('2d',{willReadFrequently:true});
 const data=ctx.getImageData(0,0,surface.width,surface.height);
 applyLook(data.data,look);ctx.putImageData(data,0,0);
 return jpeg(surface,limit>1000?.94:.86);
}
export const decodePhoto=decode;
