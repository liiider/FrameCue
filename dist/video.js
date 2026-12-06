export async function sampleClip(file,sample,signal) {
  if(signal?.aborted)return;
  const video=document.createElement('video'),url=URL.createObjectURL(file);
  video.muted=true;video.playsInline=true;video.preload='auto';
  function wait(event,action){
    return new Promise((resolve,reject)=>{
      function remove(){
        clearTimeout(timer);
        video.removeEventListener(event,success);
        video.removeEventListener('error',failure);
        signal?.removeEventListener('abort',abort);
      }
      function success(){remove();resolve();}
      function failure(){remove();reject(Error('无法解码这段视频，请改选现场照片'));}
      function abort(){remove();reject(new DOMException('已停止读取视频','AbortError'));}
      const timer=setTimeout(failure,8000);
      if(signal?.aborted){abort();return;}
      video.addEventListener(event,success,{once:true});
      video.addEventListener('error',failure,{once:true});
      signal?.addEventListener('abort',abort,{once:true});
      try{action();}catch{failure();}
    });
  }
  try{
    await wait('loadedmetadata',()=>{video.src=url;video.load();});
    if(!Number.isFinite(video.duration)||video.duration<=0)throw Error('无法读取视频时长');
    const count=Math.max(1,Math.min(14,Math.ceil(video.duration)));
    for(let i=0;i<count&&!signal?.aborted;i++){
      const t=(i+.5)*video.duration/count;
      await wait('seeked',()=>{video.currentTime=t;});
      if(!signal?.aborted)sample(video);
    }
  }finally{
    video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url);
  }
}
