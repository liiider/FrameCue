function jpegName(metadata){
  const created=new Date(metadata.created??Date.now());
  const date=Number.isFinite(created.getTime())?created.toISOString().slice(0,10):'photo';
  const key=String(metadata.id||Date.now()).slice(-8);
  return 'FrameCue-'+date+'-'+key+'.jpg';
}

function shareData(blob,name){
  if(!(blob instanceof Blob)||!blob.size||typeof File!=='function'||
     typeof navigator.share!=='function'||typeof navigator.canShare!=='function')return null;
  try{
    const data={files:[new File([blob],name,{type:'image/jpeg'})]};
    return navigator.canShare(data)?data:null;
  }catch{return null;}
}

export function jpegActionLabel(blob,metadata={}){
  return shareData(blob,jpegName(metadata))?'分享或存储照片':'下载 JPEG';
}

export async function exportJPEG(blob,metadata={}){
  if(!(blob instanceof Blob)||!blob.size)throw Error('这张照片暂时无法导出');
  const name=jpegName(metadata),data=shareData(blob,name);
  if(data){
    try{await navigator.share(data);return 'shared';}
    catch(e){if(e.name==='AbortError')return 'cancelled';}
  }
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;document.body.append(a);
  try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  return 'downloaded';
}
