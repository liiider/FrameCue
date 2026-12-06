export function canvas(w,h) {
  const element=document.createElement('canvas');
  element.width=Math.max(1,Math.round(w));
  element.height=Math.max(1,Math.round(h));
  return element;
}

const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));

export function frameRect(w,h,ratio,zoom=1,x=.5,y=.5) {
  if (!(w>0 && h>0 && Number.isFinite(ratio) && ratio>0)) throw Error('画面尚未就绪');
  const cw=Math.min(w,h*ratio)/clamp(zoom,1,3),ch=cw/ratio;
  return [(w-cw)*clamp(x,0,1),(h-ch)*clamp(y,0,1),cw,ch];
}

// Restore a recommended crop in the same pan/zoom coordinates as the viewfinder.
export function positionForCrop(width,height,ratio,box) {
  const centered={x:.5,y:.5,zoom:1};
  if(!Array.isArray(box)||box.length!==4||!box.every(Number.isFinite))return centered;
  const [left,top,wide,tall]=box;
  if(wide<=0||tall<=0||!(width>0&&height>0&&ratio>0))return centered;
  const base=Math.min(width,height*ratio);
  const zoom=clamp(base/(width*wide),1,3);
  const frameWidth=base/zoom,frameHeight=frameWidth/ratio;
  const offset=(start,available)=>available>1e-6?clamp(start/available,0,1):.5;
  return {x:offset(left*width,width-frameWidth),y:offset(top*height,height-frameHeight),zoom};
}

export function cropTitle(box,ratio) {
  const shape=ratio>1.06?'横幅':ratio<.94?'竖幅':'方幅';
  const x=box[0]+box[2]/2, y=box[1]+box[3]/2;
  const side=x<.43?'左':x>.57?'右':'';
  const vertical=y<.43?'上':y>.57?'下':'';
  const direction=side+vertical;
  return direction?'取'+direction+(vertical?'方':'侧')+'的'+shape:'从中间取'+shape;
}

const sourceByteLimit=3*1024*1024;
export async function encodeScanPhoto(image,file) {
  const ratio=image.naturalWidth/image.naturalHeight;
  const longest=Math.max(image.naturalWidth,image.naturalHeight);
  let blob=file;
  // Reuse a modest original without another JPEG generation. Larger files and
  // device-only formats become a portable, bounded editing source for IndexedDB.
  if(!(longest<=4096 && blob.size<=sourceByteLimit && /^image\/(jpeg|png|webp)$/.test(blob.type))){
    let limit=Math.min(4096,longest);
    do {
      const surface=cover(image,ratio,limit);
      try{blob=await jpeg(surface,.91);}
      finally{surface.width=1;surface.height=1;}
      if(blob.size<=sourceByteLimit)break;
      limit=Math.floor(limit*Math.min(.8,.94*Math.sqrt(sourceByteLimit/blob.size)));
    }while(limit>=1);
  }
  if(!blob.size||blob.size>sourceByteLimit)throw Error('原照片暂时无法用于裁切');
  return {type:blob.type,bytes:await blob.arrayBuffer()};
}

export function cover(source,ratio,limit=1800,rect) {
  const w=source.videoWidth||source.naturalWidth||source.width, h=source.videoHeight||source.naturalHeight||source.height;
  const [x,y,cw,ch]=rect||frameRect(w,h,ratio);
  const scale=Math.min(1,limit/Math.max(cw,ch)),out=canvas(cw*scale,ch*scale);
  out.getContext('2d').drawImage(source,x,y,cw,ch,0,0,out.width,out.height);
  return out;
}

export function jpeg(surface,quality=.9) {
  return new Promise((resolve,reject)=>surface.toBlob(blob=>blob?resolve(blob):reject(Error('无法生成照片')),'image/jpeg',quality));
}

export async function decode(src) {
  const im=new Image(),object=typeof src!=='string',url=object?URL.createObjectURL(src):src;
  im.decoding='async';
  try {
    await new Promise((resolve,reject)=>{
      im.onload=resolve;
      im.onerror=()=>reject(Error('无法读取图片，请选用 JPEG、PNG 或系统相机照片'));
      im.src=url;
    });
    return im;
  } finally {
    if(object)URL.revokeObjectURL(url);
  }
}

function stats(source) {
  const w=64,h=48,c=canvas(w,h),ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(source,0,0,w,h);
  const rgb=ctx.getImageData(0,0,w,h).data, y=new Float32Array(w*h),edge=new Float32Array(w*h);
  let dark=0,white=0,detail=0;
  for(let i=0;i<y.length;i++){
    y[i]=.2126*rgb[4*i]+.7152*rgb[4*i+1]+.0722*rgb[4*i+2];
    if(y[i]<8)dark++;
    if(y[i]>247)white++;
  }
  for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){
    const k=j*w+i;
    edge[k]=Math.hypot(y[k-1]-y[k+1],y[k-w]-y[k+w]);
    if(edge[k]>9)detail++;
  }
  const signature=[];
  for(let j=3;j<h;j+=6)for(let i=3;i<w;i+=8)signature.push(Math.round(y[j*w+i]));
  return {w,h,y,edge,signature,usable:detail>=14&&Math.max(white,dark)/y.length<.992};
}

export function similar(a,b) {
  return !!a?.length&&a.length===b?.length&&a.reduce((sum,value,i)=>sum+Math.abs(value-b[i]),0)/a.length<12;
}

const motifs=[
  {id:'thirds',title:'三分构图',targets:[[1/3,1/3],[2/3,1/3],[1/3,2/3],[2/3,2/3]]},
  {id:'center',title:'居中构图',targets:[[.5,.5]]},
  {id:'space',title:'留白构图',targets:[[.28,.57],[.72,.57]]}
];

function cue(motif,x,y) {
  if(motif==='space')return '让较多的轮廓落在'+(x<.5?'左':'右')+'侧，给'+(x<.5?'右':'左')+'侧留出干净的空间。';
  if(motif==='center')return '让主要轮廓落在十字线交点，再检查两侧边缘的留白。';
  return '把最醒目的细节放在'+(x<.5?'左':'右')+(y<.5?'上':'下')+'三分交点，微调站位让它与背景分开。';
}

export function analyze(source) {
  const s=stats(source),w=source.width,h=source.height;
  if(!s.usable)return null;
  let best=null;
  for(const ratio of [.8,1.5,1]){
    const cw=Math.min(w,h*ratio)*.86,ch=cw/ratio;
    for(const ax of [.1,.5,.9])for(const ay of [.12,.5,.88]){
      const x=(w-cw)*ax,y=(h-ch)*ay,nx=x/w,ny=y/h,nw=cw/w,nh=ch/h;
      let weights=0,ux=0,uy=0,brightness=0,count=0,left=0,right=0,clipped=0;
      for(let j=Math.ceil(ny*s.h);j<Math.min((ny+nh)*s.h,s.h);j++)for(let i=Math.ceil(nx*s.w);i<Math.min((nx+nw)*s.w,s.w);i++){
        const k=j*s.w+i,px=(i/s.w-nx)/nw,py=(j/s.h-ny)/nh,e=s.edge[k],lum=s.y[k];
        weights+=e;ux+=e*px;uy+=e*py;brightness+=lum;count++;
        if(px<.5)left+=e;else right+=e;
        if(lum<6||lum>249)clipped++;
      }
      if(!count||weights/count<1.1)continue;
      const energy=weights/count,cx=ux/weights,cy=uy/weights,balance=Math.abs(left-right)/weights;
      for(const m of motifs){
        let anchor=m.targets[0],offset=Infinity;
        for(const target of m.targets){
          const d=Math.hypot(cx-target[0],cy-target[1]);
          if(d<offset){anchor=target;offset=d;}
        }
        const bias=m.id==='space'?24*balance:m.id==='center'?3*(1-balance):7;
        const score=Math.min(energy,75)*.49-32*clipped/count-Math.abs(brightness/count-118)*.09-45*offset+bias+2*Math.min(cw/w,ch/h);
        if(!best||score>best.score)best={score,rect:[x,y,cw,ch],ratio,guide:m.id,title:m.title,cue:cue(m.id,...anchor),anchor,energy,signature:s.signature};
      }
    }
  }
  return best;
}
