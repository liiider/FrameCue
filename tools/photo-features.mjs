import jpeg from 'jpeg-js';
import {embed,side} from '../dist/scene-model.js';
import {layoutSignature} from '../dist/layout-match.js';

// Only for trusted repository fixtures. Area sampling approximates the
// browser's canvas minification without requiring a browser at build time.
export function sample(bytes){
  const photo=jpeg.decode(bytes,{useTArray:true,maxResolutionInMP:6});
  return {width:photo.width,height:photo.height,rgba:downsample(photo,side,side)};
}
export function downsample({width,height,data},w,h){
  const rgba=new Uint8Array(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const left=Math.floor(x*width/w),top=Math.floor(y*height/h);
    const right=Math.max(left+1,Math.floor((x+1)*width/w));
    const bottom=Math.max(top+1,Math.floor((y+1)*height/h));
    const pixel=(y*w+x)*4;
    for(let c=0;c<3;c++){
      let sum=0;
      for(let j=top;j<bottom;j++)for(let i=left;i<right;i++)sum+=data[(j*width+i)*4+c];
      rgba[pixel+c]=Math.round(sum/((right-left)*(bottom-top)));
    }
    rgba[pixel+3]=255;
  }
  return rgba;
}
export function features(model,bytes){
  const {width,height,rgba}=sample(bytes);
  return {width,height,layout:layoutSignature(rgba,side,side),vector:embed(model,rgba)};
}
