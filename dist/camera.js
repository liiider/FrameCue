import {icon,escapeText as esc,notify} from './ui.js';
import {analyze,similar,frameRect,cover,decode,jpeg,positionForCrop,cropTitle,encodeScanPhoto} from './imaging.js';
import {sampleClip} from './video.js';
import {saveItem,newId} from './store.js';
import {matchLayout} from './layout-match.js';
import {looks,lookFilterMatrix,renderLook} from './photo-look.js';
import {exportJPEG,jpegActionLabel} from './export-photo.js';

const guides={
  center:'M50 0v100 M0 50h100',
  leading:'M0 100 50 38 100 100 M0 38h100',
  frame:'M16 14h68v72H16z',
  thirds:'M33.33 0v100 M66.66 0v100 M0 33.33h100 M0 66.66h100',
  space:'M33.33 0v100 M0 66.66h100'
};
const noDetail='画面中的轮廓太少。换个方向，让建筑、人物或光影进入画面后再试。';
const videoReady=video=>video?.readyState>=2&&video.videoWidth>0&&video.videoHeight>0;
const clamp=v=>Math.min(1,Math.max(0,v));
const normalPosition=()=>({x:.5,y:.5,zoom:1});

function guideLines(reference){
  const type=reference?.guide||'thirds';
  const path=type==='space'&&reference?.anchor?.[0]>.5?'M66.66 0v100 M0 66.66h100':guides[type]||guides.thirds;
  return '<svg class="guide-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="'+path+'"/></svg>';
}

export function mountCamera(root,{reference,onBack,onPick,onAlbum,registerBack,onReview,landing,onStart,fieldAdvice,initialResults=[],onResults,onExplore}){
  const follow=!!reference, ratio=follow?(reference.ratio||.8):4/3;
  const secureCamera=window.isSecureContext&&!!navigator.mediaDevices?.getUserMedia;
  let active=true,phase='idle',stream=null,work=null,interval=0,readyTimer=0,permissionTimer=0;
  let alpha=.34,grid=true,photo=null,position=normalPosition(),drag=null,draft=null,previewURL=null;
  let candidates=initialResults.slice(0,6),order=Math.max(0,...candidates.map(c=>c.order)),decodedFrames=0;
  let resultsChanged=false, film=looks[0], styledShot=null,usingScanPhoto=false;
  let fallback=false,renderId=0,saved=false,photoSource='';
  const matches=new Map();
  const nativeAccept=follow?'image/*':'video/*';
  const pickerAccept=follow?'image/*':'image/*,video/*';
  root.innerHTML='<section class="shoot-shell"><header class="sub-head"><button class="round" data-c="back" aria-label="返回">'+icon('back')+'</button><h1>'+(follow?'参考跟拍':'扫描取景')+'</h1><span></span></header><div class="shoot-body"></div><input class="hidden" type="file" id="native-cam" accept="'+nativeAccept+'" capture="environment"><input class="hidden" type="file" id="image-pick" accept="'+pickerAccept+'" '+(follow?'':'multiple')+'></section>';
  const body=root.querySelector('.shoot-body'),native=root.querySelector('#native-cam'),picker=root.querySelector('#image-pick');
  const message=s=>{const n=body.querySelector('[data-msg]');if(n&&n.textContent!==s)n.textContent=s;};
  const owns=controller=>active&&work===controller&&!controller.signal.aborted;
  function cancelWork(){work?.abort();work=null;clearTimeout(permissionTimer);}
  function stopScan(){clearInterval(interval);interval=0;}
  function stopStream(){
    stopScan();clearTimeout(readyTimer);
    const tracks=stream?.getTracks()||[];stream=null;
    for(const t of tracks){t.onended=null;t.stop();}
  }
  function startWork(){cancelWork();work=new AbortController();return work;}
  function switchFromScanPhoto(){
    if(!usingScanPhoto)return;
    usingScanPhoto=false;alpha=.34;grid=true;
  }
  function clearReview(){
    if(previewURL)URL.revokeObjectURL(previewURL);
    previewURL=null;draft=null;styledShot=null;saved=false;
  }
  function setContent(html){renderId++;drag=null;body.innerHTML=html;}

  function drawPhoto(){
    const surface=body.querySelector('canvas.still');
    if(!surface||!photo)return;
    const [x,y,w,h]=frameRect(photo.width,photo.height,ratio,position.zoom,position.x,position.y);
    const scale=Math.min(1,1024/Math.max(w,h));
    const width=Math.max(1,Math.round(w*scale)),height=Math.max(1,Math.round(h*scale));
    if(surface.width!==width||surface.height!==height){surface.width=width;surface.height=height;}
    surface.getContext('2d').drawImage(photo,x,y,w,h,0,0,width,height);
  }
  function nudge(dx,dy){
    const stage=body.querySelector('.view-stage');
    if(!stage||!photo)return;
    const [, ,cw,ch]=frameRect(photo.width,photo.height,ratio,position.zoom);
    const rect=stage.getBoundingClientRect();
    if(photo.width>cw&&rect.width)position.x=clamp(position.x-dx*cw/rect.width/(photo.width-cw));
    if(photo.height>ch&&rect.height)position.y=clamp(position.y-dy*ch/rect.height/(photo.height-ch));
    drawPhoto();
  }
  function setReady(video){
    if(!active||stream!==video.srcObject||!videoReady(video))return;
    clearTimeout(readyTimer);
    const control=body.querySelector('[data-c="capture"],[data-c="scan"]');
    if(control){control.disabled=false;control.hidden=false;}
    const label=body.querySelector('[data-source-label]');
    if(label)label.textContent='实时相机';
  }
  function recoverCamera(reason){
    stopStream();phase='idle';
    if(!follow&&candidates.length){showResults();notify(reason);return;}
    cameraView(reason);
  }
  function attachStream(){
    const video=body.querySelector('video'),st=stream;
    video.srcObject=st;
    video.onloadeddata=video.onplaying=()=>setReady(video);
    readyTimer=setTimeout(()=>{
      if(active&&stream===st&&!videoReady(video)){fallback=true;recoverCamera('相机没有返回画面。可以使用系统相机或从相册选取。');}
    },8000);
    video.play().then(()=>setReady(video)).catch(()=>{
      if(active&&stream===st){fallback=true;recoverCamera('无法预览相机。可以使用系统相机或从相册选取。');}
    });
  }

  function startSession(){
    if(!landing)return;
    landing=null;
    root.querySelector('.sub-head').hidden=false;
    onStart?.();
  }
  function showLanding(){
    root.querySelector('.sub-head').hidden=true;
    const capture=secureCamera?'open':'native';
    const scanHint=secureCamera?'慢慢转动手机，再比较现场角度':'慢转一圈录段短片，再比较现场角度';
    setContent(`<section class="field-home">
      <header class="field-cover">
        <div class="field-brand" lang="en">${icon('logo',26)}FrameCue</div>
        <div class="field-intro"><h1>取个景</h1><p>环拍四周，发现身边的好构图。</p></div>
        <div class="field-window"><img class="hero-photo" src="${esc(landing.src)}" width="1440" height="900" alt="${esc(landing.alt)}" fetchpriority="high"></div>
      </header>
      <div class="home-inputs" role="group" aria-label="取景方式">
        <button type="button" class="field-action field-action-main" data-c="${capture}">
          ${icon('camera',29)}<span><strong>开始环拍</strong><small>${scanHint}</small></span>${icon('chevron',19)}
        </button>
        <button type="button" class="field-action" data-c="pick">
          ${icon('photo',29)}<span><strong>从相册选</strong><small>用已有照片或短片取景</small></span>${icon('chevron',19)}
        </button>
      </div>
    </section>`);
  }
  function cameraView(status=''){
    const live=!!stream||!!photo, opening=phase==='opening';
    const showNative=fallback||!secureCamera||opening;
    const heading=root.querySelector('.sub-head h1');
    if(heading)heading.textContent=photo?'调整取景':follow?'参考跟拍':'扫描取景';
    let content;
    if(stream)content='<video autoplay muted playsinline></video>';
    else if(photo)content='<canvas class="still" aria-label="当前取景范围"></canvas>';
    else if(follow)content='<img class="still" src="'+esc(reference.src)+'" alt="'+esc(reference.alt||reference.title)+'">';
    else content='<div class="view-empty">'+icon('scan',44)+'<strong>准备环拍</strong><span>缓慢转动手机，在想拍的方向稍作停留。</span></div>';

    const methods={leading:'引导线',thirds:'三分法',center:'中心构图',space:'留白',frame:'框式构图'};
    const caption='<header class="ref-caption finder-caption">'+(follow?
      (methods[reference.guide]?'<span class="finder-method">'+esc(methods[reference.guide])+'</span>':'')+
      '<h2>'+esc(reference.title)+'</h2>'+(reference.clue?'<p>'+esc(reference.clue)+'</p>':''):
      '<h2>转动手机，寻找角度</h2><p>在想拍的方向稍作停留，扫描后可挑选构图。</p>')+'</header>';
    const sourceText=stream?'正在连接相机':usingScanPhoto?'扫描原片':photo?photoSource:follow?(reference.cropBox?'推荐构图':'参考样片'):'相机未开启';
    const sourceHint=photo?'拖动照片调整位置':!live&&follow?'相机未开启':'';
    const sourceLine='<div class="finder-source"><strong data-source-label>'+esc(sourceText)+'</strong><span>'+esc(sourceHint)+'</span></div>';
    const filters=follow&&live?'<svg aria-hidden="true" class="film-defs"><defs>'+looks.slice(1).map(l=>'<filter id="film-'+l.id+'" color-interpolation-filters="sRGB" x="0%" y="0%" width="100%" height="100%"><feColorMatrix type="matrix" values="'+lookFilterMatrix(l)+'"/></filter>').join('')+'</defs></svg>':'';
    const ghost=follow&&live?'<img class="ghost" aria-hidden="true" alt="" src="'+esc(reference.src)+'" style="opacity:'+alpha+'">':'';
    const stageAttrs=photo?' tabindex="0" aria-label="拖动或用方向键移动照片"':'';
    const stage='<div class="view-stage '+(!live&&!follow?'waiting':'')+'" style="--frame:'+ratio+(photo?';touch-action:none':'')+'"'+stageAttrs+'>'+content+ghost+
      '<div class="guides" '+(grid&&live?'':'hidden')+'>'+guideLines(reference)+'</div></div>';
    const range=(label,key,min,max,step,value,formatted)=>'<label class="opacity-control finder-range"><span>'+label+'</span><input data-slider="'+key+'" type="range" min="'+min+'" max="'+max+'" step="'+step+'" value="'+value+'"><output>'+formatted+'</output></label>';
    const opacity=follow&&live?range('参考叠影','alpha',0,100,1,Math.round(alpha*100),Math.round(alpha*100)+'%')+'<p class="finder-alpha-hint">调至 0% 可隐藏参考叠影</p>':'';
    const zoom=photo?range('照片缩放','zoom',1,3,.05,position.zoom,position.zoom.toFixed(1)+'×'):'';
    const guidesButton='<button type="button" class="finder-side" data-c="grid" aria-label="构图线" aria-pressed="'+grid+'">'+icon('grid')+'<span>构图线</span></button>';
    const pickButton='<button type="button" class="finder-side" data-c="pick" aria-label="'+(photo?'更换照片':'从相册选取')+'">'+icon('gallery')+'<span>'+(photo?'换照片':'相册')+'</span></button>';
    const nativeLabel=follow?'用系统相机拍照':'录制环拍短片';
    const photoAction=usingScanPhoto?'采用这个取景':'确认构图';
    let take;
    if(photo)take='<button type="button" class="primary confirm-frame" data-c="capture">'+icon('check')+photoAction+'</button>';
    else if(follow)take='<button type="button" class="shutter" data-c="capture" aria-label="拍摄成片" hidden disabled><i></i></button>';
    else take='<button type="button" class="primary" data-c="scan" hidden disabled>'+icon('scan')+'开始扫描</button>';
    const actions=live?'<div class="cam-row finder-actions">'+pickButton+take+guidesButton+'</div>':
      '<div class="finder-inputs"><button type="button" class="primary wide" data-c="'+(showNative?'native':'open')+'">'+icon('camera')+(showNative?nativeLabel:'打开相机')+'</button><button type="button" class="text-link" data-c="pick">'+icon('gallery',18)+(follow?'从相册选照片':'从相册选照片或短片')+'</button></div>';
    const retry=fallback&&secureCamera&&!live&&!opening?'<button class="text-link retry-live" data-c="open">重试实时相机</button>':'';
    const advice=fieldAdvice?.hint?'<aside class="finder-advice"><strong>'+esc(fieldAdvice.title)+'</strong><p>'+esc(fieldAdvice.hint)+'</p></aside>':'';
    const hint=follow?reference.cue:'';
    const cue=hint?'<details class="finder-details"><summary>跟拍提示</summary><p class="cue finder-cue">'+esc(hint)+'</p></details>':'';
    const state='<p class="cam-status" data-msg role="status">'+esc(status)+'</p>';
    const filmTools=follow&&live?'<details class="finder-details film-tools"><summary><span>'+(photo?'缩放与色调':'拍摄色调')+'</span><span data-current-film>'+esc(film.name)+'</span></summary>'+zoom+'<div role="group" aria-label="拍摄色调" class="look-picker camera-looks">'+looks.map(l=>'<button type="button" data-film="'+l.id+'" aria-pressed="'+(l.id===film.id)+'">'+esc(l.name)+'</button>').join('')+'</div></details>':'';
    const outline=reference?.cropBox;
    const reshoot=photo?'<button type="button" class="secondary wide reshoot-frame" data-c="'+(showNative?'native':'open')+'">'+icon('camera')+(usingScanPhoto?'按这个角度重拍':showNative?'用系统相机拍照':'打开相机跟拍')+'</button>':'';
    const overview=reference?.overview&&outline?.length===4&&outline.every(Number.isFinite)
      ?'<details class="finder-details scan-overview"><summary>在扫描原图中看位置</summary><div class="crop-map"><img src="'+esc(reference.overview)+'" alt="扫描原图，边框标出推荐的取景范围"><span style="left:'+outline[0]*100+'%;top:'+outline[1]*100+'%;width:'+outline[2]*100+'%;height:'+outline[3]*100+'%"></span></div>'+reshoot+'</details>':reshoot;
    const settings=reference?.settings;
    const guidance=settings&&!photo?'<details class="finder-details finder-settings"><summary>'+(stream?'系统相机参数':'镜头与拍法')+'</summary><dl>'+
      [['镜头',settings.lens],['曝光',settings.exposure],['站位',settings.approach]].filter(([,value])=>value).map(([name,value])=>'<dt>'+name+'</dt><dd>'+esc(value)+'</dd>').join('')+'</dl></details>':'';
    setContent('<div class="finder '+(live?'finder-active':'finder-idle')+'">'+caption+'<div class="finder-image">'+sourceLine+filters+stage+'</div><div class="finder-panel">'+
      (photo||stream?opacity+actions:actions+retry)+state+cue+advice+filmTools+overview+guidance+'</div></div>');
    if(follow&&live)applyFilm();
    if(photo)drawPhoto();
    if(stream)attachStream();
  }

  function applyFilm(){
    const surface=body.querySelector('.view-stage video,.view-stage canvas.still');
    if(surface)surface.style.filter=film.id==='original'?'none':'url("#film-'+film.id+'")';
    const name=body.querySelector('[data-current-film]');
    if(name)name.textContent=film.name;
    body.querySelectorAll('[data-film]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.film===film.id)));
  }

  function resultCard(c){
    const box=c.cropBox;
    const hasMap=c.overview && Array.isArray(box) && box.length===4 && box.every(Number.isFinite);
    const source=hasMap?'<div class="scan-source-map"><img src="'+esc(c.overview)+'" alt="原场景，白框标出推荐取景范围"><span aria-hidden="true" style="left:'+100*box[0]+'%;top:'+100*box[1]+'%;width:'+100*box[2]+'%;height:'+100*box[3]+'%"></span><small>原画面</small></div>':'';
    const heading=hasMap?cropTitle(box,c.ratio):c.title;
    const motif=c.motifTitle||(hasMap?c.title:'');
    const action=c.sourceImage?'用这张照片取景':'按这个角度拍';
    return '<button class="result" data-choice="'+esc(c.id)+'"><div class="result-frame"><div class="scan-crop-preview"><img src="'+esc(c.src)+'" alt="推荐的取景效果"></div>'+source+'</div><div class="result-copy"><small>视角 '+esc(c.order)+(motif?' · '+esc(motif):'')+'</small><h3>'+esc(heading)+'</h3><p>'+action+' '+icon('chevron',15)+'</p></div></button>';
  }
  function showResults(){
    stopStream();phase='results';photo=null;matches.clear();
    candidates.sort((a,b)=>b.score-a.score);
    if(resultsChanged){onResults?.([...candidates]);resultsChanged=false;}
    setContent('<header class="result-heading"><h2 tabindex="-1">选一个构图</h2></header><div class="result-list">'+candidates.map(resultCard).join('')+
      '</div><details class="related" hidden><summary>看相近的参考图</summary><div class="match-list"></div></details><button class="text-link add-frames" data-c="pick">'+icon('plus',17)+'补充现场素材</button>');
    body.querySelector('.result-heading h2')?.focus({preventScroll:true});
    if(!onExplore)return;
    const view=renderId;
    Promise.all(candidates.map(c=>matchLayout(c).catch(()=>null))).then(refs=>{
      if(!active||view!==renderId)return;
      const related=body.querySelector('.related');
      const byReference=new Map();
      refs.forEach((ref,i)=>{
        if(!ref)return;
        const views=byReference.get(ref.id)||[];
        views.push(candidates[i].order);byReference.set(ref.id,views);
        matches.set(ref.id,ref);
      });
      if(!matches.size)return;
      related.querySelector('.match-list').innerHTML=Array.from(matches,([id,ref])=>
        '<button class="candidate-match" data-match="'+esc(id)+'"><img src="'+esc(ref.src)+'" alt=""><span>'+esc(ref.title)+'<small>对应视角 '+byReference.get(id).join('、')+'</small></span>'+icon('chevron',15)+'</button>').join('');
      related.hidden=false;
    });
  }
  function takeSample(source,importedPhoto=false){
    const w=source.videoWidth||source.naturalWidth||source.width,h=source.videoHeight||source.naturalHeight||source.height;
    if(!w||!h)return;
    decodedFrames++;
    const frame=cover(source,source.srcObject?ratio:w/h,1280),found=analyze(frame);
    if(!found)return;
    const overlap=candidates.findIndex(c=>similar(c.signature,found.signature));
    if(overlap>=0){
      const previous=candidates[overlap];
      if(previous.sourceImage&&!importedPhoto)return;
      const addsEditablePhoto=importedPhoto&&!previous.sourceImage;
      if(!addsEditablePhoto&&previous.score+1>=found.score)return;
    }
    const crop=cover(frame,found.ratio,1000,found.rect);
    const ordinal=overlap<0?++order:candidates[overlap].order;
    const overview=cover(frame,frame.width/frame.height,480).toDataURL('image/jpeg',.72);
    const [x,y,width,height]=found.rect;
    const cropBox=[x/frame.width,y/frame.height,width/frame.width,height/frame.height];
    const candidate={...found,motifTitle:found.title,title:cropTitle(cropBox,found.ratio),src:crop.toDataURL('image/jpeg',.86),overview,cropBox,id:ordinal,order:ordinal};
    resultsChanged=true;
    if(overlap>=0)candidates[overlap]=candidate;
    else candidates.push(candidate);
    candidates.sort((a,b)=>b.score-a.score);candidates.length=Math.min(candidates.length,6);
    return candidates.includes(candidate)?candidate:null;
  }
  function finish(){
    stopScan();
    if(candidates.length){showResults();return;}
    phase='live';cameraView(decodedFrames?noDetail:'画面尚未就绪。请保持手机平稳，再次开始扫描。');
  }
  function scan(){
    const video=body.querySelector('video'),button=body.querySelector('[data-c="scan"]');
    if(phase!=='live'||!videoReady(video)||!button)return;
    phase='scan';decodedFrames=0;
    const progress=body.querySelector('[data-msg]');
    progress?.setAttribute?.('role','timer');progress?.setAttribute?.('aria-live','off');
    const deadline=Date.now()+14000;
    button.dataset.c='finish';button.textContent='完成扫描';
    const tick=()=>{
      try{if(videoReady(video))takeSample(video);}
      catch{recoverCamera('画面读取中断，请重新打开相机。');return;}
      if(Date.now()>=deadline){finish();return;}
      message('缓慢转动手机 · 已找到 '+candidates.length+' 个视角 · '+Math.ceil((deadline-Date.now())/1000)+' 秒');
    };
    interval=setInterval(tick,850);tick();
  }

  async function openCamera(){
    if(!secureCamera){native.click();return;}
    startSession();const job=startWork();stopStream();photo=null;switchFromScanPhoto();phase='opening';
    cameraView('正在打开相机，也可以直接使用系统相机。');
    permissionTimer=setTimeout(()=>{
      if(!owns(job))return;
      cancelWork();fallback=true;phase='idle';cameraView('等待相机授权超时。可以使用系统相机，或重试实时相机。');
    },15000);
    try{
      const st=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1440}}});
      if(!owns(job)||document.hidden){
        st.getTracks().forEach(t=>t.stop());
        if(owns(job)){phase='idle';cameraView('相机已暂停，点打开相机继续。');}
        return;
      }
      const track=st.getVideoTracks()[0];
      if(!track||track.readyState==='ended'){st.getTracks().forEach(t=>t.stop());throw Error('unavailable');}
      stream=st;fallback=false;phase='live';
      track.onended=()=>{if(active&&stream===st)recoverCamera('相机已断开，可重新打开或选取照片。');};
      cameraView();
    }catch(e){
      if(owns(job)){fallback=true;phase='idle';cameraView(e.name==='NotAllowedError'?'实时相机未获授权。可用系统相机继续，也可在浏览器设置中允许相机。':'实时相机暂不可用。可以使用系统相机或选取照片。');}
    }finally{if(owns(job))cancelWork();}
  }
  function beginPicker(input){
    if(phase==='opening'){cancelWork();phase='idle';cameraView();}
    input.click();
  }
  async function importFiles(input){
    const all=Array.from(input.files||[]);input.value='';
    if(!all.length)return;
    startSession();
    const files=all.slice(0,follow?1:12),job=startWork();
    stopStream();phase='importing';decodedFrames=0;
    setContent('<div class="empty-state">'+icon('scan',40)+'<h2>'+(follow?'读取照片':'正在分析画面')+'</h2><p data-msg role="status"></p><button class="secondary" data-c="cancel-import">取消</button></div>');
    let failures=0;
    for(const [idx,file] of files.entries()){
      if(!owns(job))return;
      message((follow?'正在读取':'正在分析')+' '+(idx+1)+' / '+files.length);
      try{
        if(!follow&&(file.type.startsWith('video/')||/\.(mov|mp4|m4v|webm)$/i.test(file.name))){
          await sampleClip(file,takeSample,job.signal);continue;
        }
        const source=await decode(file);if(!owns(job))return;
        if(follow){
          photo=cover(source,source.naturalWidth/source.naturalHeight,3200);
          photoSource=input===native?'系统相机照片':'相册照片';
          position=normalPosition();switchFromScanPhoto();phase='align';cameraView();
        }else{
          const candidate=takeSample(source,true);
          if(candidate){
            const encoded=await encodeScanPhoto(source,file);
            if(!owns(job))return;
            candidate.sourceImage=encoded;
          }
        }
      }catch{failures++;}
    }
    if(!owns(job))return;
    cancelWork();
    if(!follow&&candidates.length)showResults();
    else if(phase==='importing'){
      phase=photo?'align':'idle';
      cameraView(failures?'无法读取这个文件，请改选相机照片、JPEG、PNG 或设备支持的短片。':noDetail);
    }
    if(failures&&(!follow&&candidates.length||photo))notify('部分文件无法读取，已保留可用画面');
    else if(all.length>files.length)notify('本次分析了前 '+files.length+' 项，可继续补充照片');
  }
  async function openScanPhoto(){
    const job=startWork();
    phase='loading-photo';
    setContent('<p class="cam-status" role="status">正在打开推荐取景…</p>');
    try{
      const {bytes,type}=reference.sourceImage;
      const image=await decode(new Blob([bytes],{type}));
      if(!owns(job))return;
      photo=image;
      position=positionForCrop(image.naturalWidth,image.naturalHeight,ratio,reference.cropBox);
      alpha=0;grid=false;usingScanPhoto=true;phase='align';cameraView();
    }catch{
      if(owns(job)){phase='idle';cameraView('这张原片暂时无法打开，可以重新取景或从相册选取。');}
    }finally{if(owns(job))cancelWork();}
  }
  function cancelImport(){
    cancelWork();
    if(!follow&&candidates.length){showResults();return;}
    phase=photo?'align':'idle';cameraView();
  }

  let requestReviewBack;
  function renderReview(){
    if(!active||!draft||!previewURL||phase==='saving')return false;
    cancelWork();stopStream();phase='review';
    const look=looks.find(l=>l.id===draft.preferredLook);
    const heading=root.querySelector('.sub-head h1');
    if(heading){heading.textContent='成片预览';heading.tabIndex=-1;}
    const referenceLabel=reference.cropBox?'推荐构图':'参考';
    setContent('<section class="review finder-review" aria-label="成片预览">'+
      '<div class="compare-picker" role="group" aria-label="对照构图"><button type="button" data-compare="photo" aria-pressed="true">成片</button><button type="button" data-compare="reference" aria-pressed="false">'+referenceLabel+'</button></div>'+
      '<div class="compare-frame" style="--frame:'+ratio+'"><img data-preview="photo" src="'+previewURL+'" alt="我的成片"><img data-preview="reference" src="'+esc(reference.src)+'" alt="'+esc(reference.title)+'的参考构图" hidden></div>'+
      '<div class="review-caption"><strong>'+esc(reference.title)+'</strong><small>'+draft.width+' × '+draft.height+(look&&look.id!=='original'?' · '+esc(look.name):'')+'</small></div>'+
      '<button class="primary wide" data-c="save">'+icon('check')+'存入作品</button><p data-msg role="status"></p></section>');
    window.scrollTo?.(0,0);
    heading?.focus({preventScroll:true});
    return true;
  }

  function leaveReview(){
    if(phase==='saving')return false;
    if(phase!=='review')return true;
    phase=photo?'align':'idle';
    if(photo){cameraView();body.querySelector('[data-c="capture"]')?.focus();}
    else openCamera();
    return true;
  }

  async function shutter(){
    if(phase!=='live'&&phase!=='align')return;
    const src=photo||body.querySelector('video');
    if(!src||(!photo&&!videoReady(src))){message('画面尚未就绪，请稍后再拍。');return;}
    const job=startWork();phase='capturing';
    const captureButton=body.querySelector('[data-c="capture"]');
    if(captureButton){
      captureButton.disabled=true;
      captureButton.setAttribute('aria-busy','true');
      captureButton.setAttribute('aria-label','正在生成预览');
      if(photo)captureButton.textContent='正在生成预览…';
    }
    message('正在生成成片预览…');
    try{
      const rect=photo?frameRect(photo.width,photo.height,ratio,position.zoom,position.x,position.y):undefined;
      const image=cover(src,ratio,2400,rect);
      stopStream();
      const capturedLook=film,styled=capturedLook.id!=='original';
      const blob=await jpeg(image,.93);
      if(!owns(job))return;
      const [thumb,graded]=await Promise.all([styled?renderLook(image,capturedLook,480):jpeg(cover(image,image.width/image.height,480),.8),styled?renderLook(image,capturedLook,Math.max(image.width,image.height)):null]);
      if(!owns(job))return;
      clearReview();styledShot=graded;draft={id:newId(),kind:'photo',preferredLook:capturedLook.id,title:reference.title,created:Date.now(),image:blob,thumb,width:image.width,height:image.height};
      previewURL=URL.createObjectURL(styledShot||blob);
      renderReview();
      requestReviewBack=onReview?.({leave:leaveReview,enter:renderReview});
    }catch(e){if(owns(job)){phase=photo?'align':'idle';cameraView('照片生成失败，请重新取景。');}}
    finally{if(owns(job))cancelWork();}
  }
  async function save(button){
    if(phase!=='review'||saved||!draft)return;
    phase='saving';button.disabled=true;button.textContent='正在保存…';
    const shot=draft;
    try{
      await saveItem(shot);
      if(active){saved=true;notify('已存入「作品」');onAlbum(shot.id);}
    }catch{
      if(active){
        phase='review';button.disabled=false;button.textContent='重试保存';
        const status=body.querySelector('[data-msg]');
        if(status)status.innerHTML='暂时无法存入作品，可先保留这张成片。<button class="secondary" data-c="export">'+jpegActionLabel(styledShot||draft.image,draft)+'</button>';
      }
    }
  }
  function back(){
    if(phase==='saving')return;
    if(phase==='importing'){cancelImport();return;}
    if(phase==='review'){if(!requestReviewBack?.())leaveReview();return;}
    onBack();
  }
  function click(e){
    const b=e.target.closest('button');
    if(!b||!active||phase==='saving'||phase==='capturing'&&b.dataset.c!=='back')return;
    if(b.dataset.compare&&phase==='review'){
      const selected=b.dataset.compare;
      body.querySelectorAll('[data-preview]').forEach(img=>{img.hidden=img.dataset.preview!==selected;});
      body.querySelectorAll('[data-compare]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.compare===selected)));
      return;
    }
    if(b.dataset.film){
      const choice=looks.find(l=>l.id===b.dataset.film);
      if(choice){film=choice;applyFilm();}
      return;
    }
    if(b.dataset.choice){const c=candidates.find(v=>String(v.id)===b.dataset.choice);if(c)onPick(c);return;}
    if(b.dataset.match){const r=matches.get(b.dataset.match);if(r)onExplore?.(r);return;}
    switch(b.dataset.c){
      case 'back':back();break;
      case 'open':openCamera();break;
      case 'native':beginPicker(native);break;
      case 'pick':beginPicker(picker);break;
      case 'cancel-import':cancelImport();break;
      case 'scan':scan();break;
      case 'finish':finish();break;
      case 'grid':grid=!grid;body.querySelector('.guides').hidden=!grid;b.setAttribute('aria-pressed',String(grid));break;
      case 'capture':shutter();break;
      case 'export':if(draft)exportJPEG(styledShot||draft.image,draft).catch(()=>notify('请长按预览图保存照片'));break;
      case 'save':save(b);break;
    }
  }
  function slider(e){
    if(!e.target.dataset.slider)return;
    const value=Number(e.target.value),out=e.target.parentElement.querySelector('output');
    if(e.target.dataset.slider==='alpha'){
      alpha=value/100;body.querySelector('.ghost').style.opacity=alpha;out.textContent=value+'%';
    }else if(photo){
      position.zoom=value;out.textContent=value.toFixed(1)+'×';drawPhoto();
    }
  }
  function pointer(e){
    if(!photo||phase!=='align')return;
    const stage=e.target.closest('.view-stage');
    if(!stage)return;
    if(e.type==='pointerdown'&&drag===null){
      drag={id:e.pointerId,x:e.clientX,y:e.clientY};stage.setPointerCapture(e.pointerId);
    }else if(drag?.id===e.pointerId){
      if(e.type==='pointermove'){nudge(e.clientX-drag.x,e.clientY-drag.y);drag.x=e.clientX;drag.y=e.clientY;}
      else drag=null;
    }
  }
  const arrows={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]};
  function keyboard(e){if(photo&&e.target.matches('.view-stage')&&arrows[e.key]){e.preventDefault();nudge(...arrows[e.key]);}}
  function pause(){if(stream||phase==='opening'){cancelWork();recoverCamera('相机已暂停，点打开相机继续。');}}
  const visibility=()=>{if(document.hidden)pause();};
  const readNative=()=>importFiles(native),readPicker=()=>importFiles(picker);
  const pointerEvents=['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'];
  root.addEventListener('click',click);body.addEventListener('input',slider);body.addEventListener('keydown',keyboard);
  for(const event of pointerEvents)body.addEventListener(event,pointer);
  native.addEventListener('change',readNative);picker.addEventListener('change',readPicker);
  document.addEventListener('visibilitychange',visibility);window.addEventListener('pagehide',pause);
  registerBack?.(back);
  if(landing)showLanding();
  else if(reference?.sourceImage)openScanPhoto();
  else if(!follow&&candidates.length)showResults();
  else cameraView();
  return ()=>{
    active=false;cancelWork();stopStream();clearReview();photo=null;
    document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pagehide',pause);
    root.removeEventListener('click',click);body.removeEventListener('input',slider);body.removeEventListener('keydown',keyboard);
    for(const event of pointerEvents)body.removeEventListener(event,pointer);
    native.removeEventListener('change',readNative);picker.removeEventListener('change',readPicker);
  };
}
