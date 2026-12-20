// The active worker owns the cache generation. A cache name alone is not
// evidence of a completed install (especially after quota eviction).
export async function prepareOffline(status){
  if(!window.isSecureContext||!('serviceWorker' in navigator)){
    if(status)status.textContent='离线启动需要通过可信 HTTPS 地址在线打开并缓存一次。';
    return;
  }
  const worker=navigator.serviceWorker.controller;
  if(!worker){
    if(status)status.textContent='离线资源尚未就绪，请保持联网并刷新页面。';
    return;
  }
  if(!status){worker.postMessage('prepare-offline');return;}
  status.textContent='正在检查并补齐本机离线资源，首次准备约需 38 MB…';
  const channel=new MessageChannel();
  const done=message=>{
    clearTimeout(timer);
    channel.port1.close();
    status.textContent=message;
  };
  const timer=setTimeout(()=>done('准备离线资源需要更多时间，请联网后重试。'),120000);
  channel.port1.onmessage=({data})=>{
    if(data.ready)done('离线资源已就绪，可取景、匹配参考图和保存成片。');
    else if(data.total)done('已缓存 '+data.count+' / '+data.total+' 项，部分内容离线时不可用。请联网并检查设备空间。');
    else done('暂时无法写入离线缓存，请检查设备剩余空间。');
  };
  worker.postMessage('prepare-offline',[channel.port2]);
}

export function startOffline(){
  if(!window.isSecureContext||!('serviceWorker' in navigator))return;
  const refresh=()=>prepareOffline(document.querySelector('[data-cache-status]'));
  navigator.serviceWorker.addEventListener('controllerchange',refresh);
  window.addEventListener('online',refresh);
  navigator.serviceWorker.register('/sw.js').then(()=>{
    if(navigator.serviceWorker.controller)refresh();
  }).catch(()=>{
    if(navigator.serviceWorker.controller){refresh();return;}
    const el=document.querySelector('[data-cache-status]');
    if(el)el.textContent='离线安装失败，请检查网络连接并刷新。';
  });
}
