import {icon,escapeText as E,notify,dismissPreviousNotice} from './ui.js';
import {references} from './references.js';
import {mountCamera} from './camera.js';
import {mountPlanner} from './planner.js';
import {listItems,itemIds,saveItem,getItem,hasItem,removeItem,readScan,saveScan,newId} from './store.js';
import {looks,renderLook,decodePhoto} from './photo-look.js';
import {settingsFor} from './field-tips.js';
import {exportJPEG,jpegActionLabel} from './export-photo.js';
import {decode,cover,jpeg} from './imaging.js';

const app=document.querySelector('#app'),tabs=document.querySelector('#tabs');
let clean=()=>{},pageToken=0,filter='全部',albumFilter='photo';
let currentPhoto=null,urls=[],importing=false;
const nav=[['home','scan','取景'],['refs','gallery','参考'],['timing','sun','时机'],['album','album','作品']];
const scanMemory=new Map();
const planKey=(p,start,refId)=>'plan-'+p.lat+'-'+p.lon+'-'+start+(refId?'~'+refId:'');
async function scanResults(id){
 if(scanMemory.has(id))return scanMemory.get(id);
 return readScan(id).catch(()=>[]);
}
function rememberScan(id,results){
 scanMemory.delete(id);scanMemory.set(id,[...results]);
 if(scanMemory.size>4)scanMemory.delete(scanMemory.keys().next().value);
 saveScan(id,results).catch(()=>notify('这次扫描暂时只能在本页保留，仍可继续跟拍'));
}
let shownPath='';
const positions=new Map(),returnControls=new Map();
const controlKeys=['data-go','data-choice','data-match','data-c','data-act','data-action','data-filter','data-kind'];
function controlKey(button){
 if(!button)return null;
 const attr=controlKeys.find(key=>button.hasAttribute(key));
 if(!attr)return null;
 const selector='button['+attr+'="'+CSS.escape(button.getAttribute(attr))+'"]';
 return {selector,index:[...app.querySelectorAll(selector)].indexOf(button)};
}
function restoreControl(key){
 if(!key)return null;
 const target=app.querySelectorAll(key.selector)[key.index];
 return target?.getClientRects().length?target:null;
}
app.addEventListener('click',event=>{
 const button=event.target.closest('button');
 if(!button||button.hasAttribute('data-back')||button.dataset.c==='back')return;
 const key=controlKey(button);
 if(key)returnControls.set(shownPath,key);
},true);
// Back dismisses the unsaved preview exactly like its on-screen back button.
// The pixels stay in this camera session; history stores only an entry ID.
let reviewHistory=null,expiredReviewHash=history.state?.framecueReview?location.hash:null;
function openReviewHistory({enter,leave}){
 const review={id:newId(),hash:location.hash,visible:true,enter,leave};
 reviewHistory=review;
 const entry={...history.state,framecueReview:review.id};
 if(history.state?.framecueReview)history.replaceState(entry,'');
 else history.pushState(entry,'');
 expiredReviewHash=null;
 return ()=>{
   if(reviewHistory!==review||history.state?.framecueReview!==review.id)return false;
   if(!review.backPending){review.backPending=true;history.back();}
   return true;
 };
}
window.addEventListener('popstate',()=>{
 const marker=history.state?.framecueReview;
 if(!reviewHistory||reviewHistory.hash!==location.hash){
   // Refresh discards the in-memory draft. Back from the recovered camera
   // skips its duplicate base entry, but does not navigate while loading.
   const returningFromExpired=expiredReviewHash===location.hash&&!marker;
   expiredReviewHash=marker?location.hash:null;
   if(returningFromExpired)history.back();
   return;
 }
 reviewHistory.backPending=false;
 if(marker===reviewHistory.id){
   if(!reviewHistory.visible)reviewHistory.visible=reviewHistory.enter()!==false;
 }else if(reviewHistory.visible){
   reviewHistory.visible=reviewHistory.leave()===false;
 }
});
document.addEventListener('pointerdown',()=>{document.documentElement.dataset.inputMode='pointer';},true);
document.addEventListener('keydown',event=>{
 if(event.key==='Tab'||event.key==='Enter'||event.key===' ')document.documentElement.dataset.inputMode='keyboard';
},true);
if('scrollRestoration' in history)history.scrollRestoration='manual';
function route(path,replace=false,state={}){
 if(path==='scan')path='scan/'+newId();
 const from=location.hash.slice(1)||'home';
 if(path===from)return;
 expiredReviewHash=null;
 if(history.state?.framecueReview)history.replaceState({...state,framecueFrom:from},'','#'+path);
 else if(replace)history.replaceState({...history.state,...state},'','#'+path);
 else history.pushState({...state,framecueFrom:from},'','#'+path);
 render(replace);
}
function goBackTo(path){
 if(history.state?.framecueFrom===path)history.back();
 else route(path,true);
}
function blobUrl(blob){const url=URL.createObjectURL(blob);urls.push(url);return url;}
function header(title,extra=''){return '<header class="page-head"><h1>'+title+'</h1>'+extra+'</header>';}
function goButton(path,label,symbol,cls='secondary'){return '<button class="'+cls+'" data-go="'+E(path)+'">'+icon(symbol)+label+'</button>';}
function subhead(label,back){return '<header class="sub-head"><button class="round" data-back data-go="'+E(back)+'" aria-label="返回">'+icon('back')+'</button><h1>'+E(label)+'</h1><span></span></header>';}
function navBar(page,contextual=false){
 const active=page==='detail'?'refs':page==='photo'?'album':page;tabs.hidden=contextual||!nav.some(i=>i[0]===page);
 tabs.innerHTML=nav.map(([p,s,label])=>'<a href="#'+p+'" '+(p===active?'aria-current="page"':'')+'>'+icon(s,23)+'<span>'+label+'</span></a>').join('');
 document.body.classList.toggle('immersive',tabs.hidden);
}
function frameStyle(ratio){
 return Number.isFinite(ratio)&&ratio>0?' style="--image-ratio:'+ratio+';--photo-ratio:'+ratio+'"':'';
}
function referenceTile(r){
 const guides={leading:'引导线',thirds:'三分构图',center:'中心构图',frame:'框架构图',space:'留白构图'};
 const technique=r.id==='shore-light'?'低机位':r.id==='layers-in-ice'?'层次构图':guides[r.guide];
 const labels=[r.category,r.kind==='ref'?'':technique].filter(Boolean);
 return `<button type="button" class="reference-card" data-go="detail/${E(r.id)}">
   <div class="reference-image"${frameStyle(r.ratio)}><img loading="lazy" src="${E(r.src)}" alt="${E(r.alt||r.title)}"></div>
   <div class="reference-meta">
     <small>${labels.map(E).join(' · ')}</small>
     <h3>${E(r.title)}</h3>
     ${r.clue?'<span>'+E(r.clue)+'</span>':''}
   </div>
 </button>`;
}
async function library(token){
 app.innerHTML=`<section class="field-library">
   <header class="field-library-head">
     <div class="field-brand" lang="en">${icon('logo',26)}FrameCue</div>
     <div class="field-library-title"><h1>参考图库</h1>
       <button type="button" class="import-ref" data-action="addref" aria-label="导入参考图">${icon('upload',17)}导入</button>
     </div>
   </header>
   <div class="field-library-body">
     <input id="ref-upload" hidden type="file" accept="image/*">
     <p class="import-error" role="status" hidden></p>
     <div class="filter-row" role="group" aria-label="参考图类别"></div>
     <div class="gallery-grid reference-library"></div>
   </div>
 </section>`;
 const upload=app.querySelector('#ref-upload');upload.onchange=async()=>{
  const file=upload.files?.[0];if(!file||importing)return;importing=true;upload.value='';const errorLine=app.querySelector('.import-error');errorLine.hidden=true;notify('正在导入参考图…');
  try{const im=await decode(file),ratio=im.naturalWidth/im.naturalHeight,id=newId();
   await saveItem({id,kind:'ref',created:Date.now(),title:file.name.replace(/\.[^.]+$/,'')||'我的参考图',category:'我导入的',guide:'thirds',ratio,cue:'先对齐主要轮廓，再移动手机微调主体和边缘的位置。',image:await jpeg(cover(im,ratio,2000)),thumb:await jpeg(cover(im,ratio,520),.82)});
   if(token===pageToken)route('detail/'+id);
  }catch{if(token===pageToken){errorLine.textContent='未能导入图片。请重选 JPEG 或 PNG，或检查设备剩余空间。';errorLine.hidden=false;}}finally{importing=false;}
 };
 const imported=await listItems('ref').catch(()=>[]);if(token!==pageToken)return;
 const builtIns=[...references];
 const galleryOrder=['shore-light','street-portrait','sunset-pier','layers-in-ice','lake-pavilion','winter-forest'];
 const rank=id=>galleryOrder.includes(id)?galleryOrder.indexOf(id):galleryOrder.length;
 builtIns.sort((a,b)=>rank(a.id)-rank(b.id));
 const all=[...builtIns,...imported.filter(item=>item.kind==='ref').map(item=>({
   ...item,category:'我导入的',src:blobUrl(item.thumb||item.image)
 }))];
 const categories=['全部',...new Set(all.map(r=>r.category))];
 if(!categories.includes(filter))filter='全部';
 const filterRow=app.querySelector('.filter-row');
 const grid=app.querySelector('.reference-library');
 filterRow.innerHTML=categories.map(category=>
   '<button type="button" data-filter="'+E(category)+'">'+E(category)+'</button>'
 ).join('');
 function showCategory(category){
   filter=category;
   for(const button of filterRow.querySelectorAll('[data-filter]')){
     button.setAttribute('aria-pressed',String(button.dataset.filter===category));
   }
   const selected=category==='全部'?all:all.filter(ref=>ref.category===category);
   const columns=[[],[]];
   selected.forEach((ref,index)=>columns[index%2].push(referenceTile(ref)));
   grid.innerHTML=columns.map(cards=>'<div class="reference-column">'+cards.join('')+'</div>').join('');
 }
 filterRow.onclick=event=>{
   const button=event.target.closest('[data-filter]');
   if(button&&button.dataset.filter!==filter)showCategory(button.dataset.filter);
 };
 showCategory(filter);
}
async function findRef(id,token,scanId){
 if(!id)return null;
 let r=references.find(x=>String(x.id)===id);
 if(scanId&&id.startsWith('candidate-')){
   const results=await scanResults(scanId);
   r=results.find(c=>'candidate-'+c.id===id);
   return r?{...r,id}:null;
 }
 if(!r){const x=await getItem(id).catch(()=>null);if(token!==pageToken)return null;if(x?.kind==='ref')r={...x,src:blobUrl(x.image)};}
 if(!r)return null;
 if(!Number.isFinite(r.ratio)){const im=await decode(r.src);r={...r,ratio:im.naturalWidth/im.naturalHeight};}
 return {...r,settings:settingsFor(r.id)||r.settings};
}
function detail(r,scanId){
 const source=scanId?'/'+scanId:'';
 const back=scanId?'scan/'+scanId:history.state?.framecueFrom==='home'?'home':'refs';
 app.innerHTML=subhead('构图参考',back)+'<article class="ref-detail"><img class="detail-photo" src="'+E(r.src)+'" alt="'+E(r.alt||r.title)+'"><div class="detail-label"><small>'+E(r.category||'扫描构图')+'</small><h2>'+E(r.title)+'</h2><p>'+E(r.cue)+'</p></div>'+
 '<div class="detail-actions">'+goButton('follow/'+r.id+source,'按这张跟拍','camera','primary wide')+goButton('timing/'+r.id+source,'选拍摄时间','clock','text-link')+'</div>'+
 (r.settings?'<details class="settings"><summary>现场拍法与曝光建议</summary><p>'+E(r.settings.lens)+'</p><p>'+E(r.settings.exposure)+'</p><p>'+E(r.settings.approach)+'</p></details>':'')+
 (r.author?'<p class="credit">摄影 · '+(r.source&&/^https?:\/\//i.test(r.source)?'<a target="_blank" rel="noopener" href="'+E(r.source)+'">'+E(r.author)+'</a>':E(r.author))+(r.license?' · '+(r.licenseUrl?'<a target="_blank" rel="noopener" href="'+E(r.licenseUrl)+'">'+E(r.license)+'</a>':E(r.license)):'')+(r.rightsSource?' · <a href="'+E(r.rightsSource)+'" target="_blank" rel="noopener">授权出处</a>':'')+'</p>':'')+
 (r.kind==='ref'?deleteButton(r,'这张参考图'):'')+'</article>';
}
function planTime(plan,now){
 const start=Date.parse(plan.startAt),end=Date.parse(plan.endAt);
 const past=Number.isFinite(end)&&end<=now,ongoing=start<=now&&end>now;
 const state=ongoing?'正在进行':past?'已结束':'';
 if(!Number.isFinite(start))return {past,ongoing,start:Infinity,label:plan.time||plan.date||'',state};
 try{
   const zone={timeZone:plan.timezone||plan.place?.timezone||undefined};
   const day=new Intl.DateTimeFormat('en-CA',{...zone,year:'numeric',month:'2-digit',day:'2-digit'});
   const dayCode=date=>Date.parse(day.format(date)+'T00:00:00Z');
   const difference=Math.round((dayCode(start)-dayCode(now))/86400000);
   const date=difference===0?'今天':difference===1?'明天':new Intl.DateTimeFormat('zh-CN',{...zone,year:'numeric',month:'short',day:'numeric'}).format(start);
   const clock=new Intl.DateTimeFormat('zh-CN',{...zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
   return {past,ongoing,start,state,label:date+' '+clock.format(start)+(Number.isFinite(end)?'–'+clock.format(end):'')};
 }catch{return {past,ongoing,start,state,label:plan.time||plan.date||''};}
}
function planCard({plan,when},available){
 const linked=available.has(plan.refId);
 const action=goButton(linked?'follow/'+plan.refId+(plan.scanOrigin?'/'+plan.scanOrigin:''):'scan',linked?'按计划跟拍':'现场取景','camera','text-link');
 const missing=plan.refId&&!linked?'<p>原参考图已移除，仍可按这个时段取景。</p>':'';
 const title=plan.refTitle||plan.title;
 const hint=plan.settings?.steady||plan.notes||'';
 return '<article class="plan-item" data-field-title="'+E([plan.location,plan.title].filter(Boolean).join(' · '))+'" data-field-hint="'+E(hint)+'">'+icon('sun')+'<div><p class="plan-when">'+(when.ongoing?'正在进行 · ':'')+E(when.label)+'</p><h3>'+E(title)+'</h3><small>'+E([plan.location,plan.refTitle&&plan.title].filter(Boolean).join(' · '))+'</small>'+(when.past?'':action)+'<details class="plan-extra"><summary>计划详情</summary>'+missing+'<p>'+E(plan.notes)+'</p>'+deleteButton(plan,'这个计划')+'</details></div></article>';
}
async function album(token){
 app.innerHTML=header('我的作品','<button class="text-link" data-go="help">使用说明</button>')+'<div class="filter-row"><button data-kind="photo" aria-pressed="'+(albumFilter==='photo')+'">成片</button><button data-kind="plan" aria-pressed="'+(albumFilter==='plan')+'">拍摄计划</button></div><div class="journal"></div>';
 let items;try{items=await listItems(albumFilter);}catch{if(token===pageToken)app.querySelector('.journal').textContent='本机存储暂不可用，请检查浏览器存储设置。';return;}if(token!==pageToken)return;
 const rows=items.filter(x=>x.kind===albumFilter), dest=app.querySelector('.journal');
 if(!rows.length){dest.innerHTML='<div class="empty-state">'+icon(albumFilter==='photo'?'album':'sun',42)+'<h2>'+(albumFilter==='photo'?'还没有成片':'还没有拍摄计划')+'</h2><p>'+(albumFilter==='photo'?'从「取景」或「参考」拍好第一张，保存后就能在这里找到。':'在「时机」选择地点和时段，保存后可以从这里继续拍。')+'</p></div>';return;}
 if(albumFilter==='plan'){
   const ownedRefs=await itemIds('ref');if(token!==pageToken)return;
   const available=new Set([...references.map(r=>r.id),...ownedRefs]);
   const now=Date.now(),dated=rows.map(plan=>({plan,when:planTime(plan,now)}));
   const next=dated.filter(x=>!x.when.past).sort((a,b)=>a.when.start-b.when.start);
   const past=dated.filter(x=>x.when.past).sort((a,b)=>b.when.start-a.when.start);
   dest.innerHTML=next.map(x=>planCard(x,available)).join('')+(past.length?'<details class="past-plans"><summary>已结束的计划（'+past.length+'）</summary>'+past.map(x=>planCard(x,available)).join('')+'</details>':'');return;
 }
 dest.innerHTML='<p class="count-line">'+rows.length+' 张成片 · 保存在本机</p><div class="gallery-grid">'+rows.map(x=>'<button class="reference-card" data-go="photo/'+E(x.id)+'"><div class="reference-image"'+frameStyle(x.width/x.height)+'><img src="'+blobUrl(x.thumb||x.image)+'" alt="'+E(x.title)+'"></div><div class="reference-meta"><span>'+E(new Date(x.created).toLocaleDateString('zh-CN'))+'</span><h3>'+E(x.title)+'</h3></div></button>').join('')+'</div>';
}
function exportButtonContent(blob,item){
 const label=jpegActionLabel(blob,item);
 return icon(label==='下载 JPEG'?'down':'upload')+'<span>'+label+'</span>';
}
function showPhoto(x){
 const original=blobUrl(x.image),session={item:x,source:null,look:looks[0],revision:0,preview:null,working:false,original};
 currentPhoto=session;
 const date=new Date(x.created).toLocaleDateString('zh-CN',{year:'numeric',month:'long',day:'numeric'});
 const size=x.width&&x.height?x.width+' × '+x.height+' 像素':'';
 app.innerHTML=subhead('我的成片','album')+'<article class="ref-detail"><img class="detail-photo" src="'+original+'" alt="'+E(x.title)+'">'+
   '<div class="detail-label"><small>'+E(date)+'</small><h2>'+E(x.title)+'</h2></div>'+
   '<div class="cam-choices"><button class="primary" data-action="export">'+exportButtonContent(x.image,x)+'</button></div><p class="look-description" data-export-status role="status"></p>'+
   '<fieldset class="look-picker"><legend>成片色调</legend>'+looks.map((look,i)=>'<button data-look="'+look.id+'" aria-pressed="'+(i===0)+'">'+(look.id==='original'?'不调色':look.name)+'</button>').join('')+'</fieldset>'+
   '<p class="look-description" data-look-status role="status"></p><button type="button" class="secondary wide" data-action="save-look" hidden>另存调色副本</button>'+
   '<details class="settings" data-recipe hidden><summary>调色参数</summary><p></p></details>'+
   '<details class="plan-extra"><summary>照片信息与管理</summary>'+(size?'<p>'+E(size)+'</p>':'')+deleteButton(x,'这张成片')+'</details></article>';
 if(x.preferredLook&&x.preferredLook!=='original')chooseLook(x.preferredLook);
}
function sourceImage(session){
 if(!session.source)session.source=decodePhoto(session.item.image).catch(e=>{session.source=null;throw e;});
 return session.source;
}
async function chooseLook(id){
 const session=currentPhoto,look=looks.find(l=>l.id===id);
 if(!session||!look||session.working)return;
 const generation=++session.revision;
 const image=app.querySelector('.detail-photo'),status=app.querySelector('[data-look-status]'),recipe=app.querySelector('[data-recipe]');
 const save=app.querySelector('[data-action="save-look"]'),share=app.querySelector('[data-action="export"]');
 app.querySelector('[data-export-status]').textContent='';
 app.querySelectorAll('[data-look]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.look===id)));
 session.look=look;session.graded=null;save.hidden=true;save.disabled=true;share.disabled=true;recipe.hidden=true;
 try{
   if(id==='original'){image.src=session.original;status.textContent='';}
   else{
     status.textContent='正在应用色调…';
     const preview=await renderLook(await sourceImage(session),look,800);
     if(currentPhoto!==session||generation!==session.revision)return;
     if(session.preview)URL.revokeObjectURL(session.preview);
     session.preview=blobUrl(preview);image.src=session.preview;
     const shift=value=>value>0?'+'+value:String(value);
     recipe.querySelector('p').textContent='饱和度 '+Math.round(look.saturation*100)+'% · 对比度 '+Math.round(look.contrast*100)+'% · 红通道 '+shift(look.warmth)+' · 蓝通道 '+shift(-look.warmth);
     recipe.hidden=false;
     // Prepare the full-size JPEG before the tap that opens the system share sheet.
     const graded=await renderLook(await sourceImage(session),look,Math.max(session.item.width,session.item.height));
     if(currentPhoto!==session||generation!==session.revision)return;
     session.graded=graded;save.hidden=false;status.textContent='';
   }
 }catch{
   if(currentPhoto===session&&generation===session.revision){await chooseLook('original');status.textContent='这个色调暂时无法应用，已恢复到调整前的画面。';}
 }finally{
   if(currentPhoto===session&&generation===session.revision){
     share.innerHTML=exportButtonContent(session.graded||session.item.image,session.item);
     share.disabled=false;save.disabled=false;
   }
 }
}
async function saveLook(){
 const session=currentPhoto;if(!session||session.working||session.look.id==='original'||!session.graded)return;
 session.working=true;
 const token=session.revision,look=session.look,source=session.item;
 try{
   const id=newId(),thumb=await renderLook(await sourceImage(session),look,480);
   if(currentPhoto!==session||session.revision!==token)return;
   await saveItem({...source,id,created:Date.now(),title:source.title+' · '+look.name,look:look.id,preferredLook:'original',image:session.graded,thumb});
   if(currentPhoto===session){notify('调色副本已存入作品');route('photo/'+id);}
 }catch{if(currentPhoto===session)app.querySelector('[data-look-status]').textContent='副本未能存入作品，可用照片下方的按钮保存当前色调。';}
 finally{session.working=false;}
}
function deleteButton(item,label){
 return '<button type="button" class="delete-item" data-remove="'+E(item.id)+'" data-kind-label="'+E(label)+'">删除'+E(label)+'</button>';
}
async function exportPhoto(){
 const session=currentPhoto;
 if(!session)return;
 const status=app.querySelector('[data-export-status]');
 try{
   const result=await exportJPEG(session.look.id==='original'?session.item.image:session.graded,session.item);
   if(currentPhoto===session)status.textContent=result==='downloaded'?'JPEG 已提交下载，可在浏览器的下载列表中查看。':'';
 }catch{
   if(currentPhoto===session)status.textContent='照片暂时无法导出。可以重试，或长按上方照片打开存储选项。';
 }
}
async function deleteSelected(button){
 if(!window.confirm('从本机删除'+button.dataset.kindLabel+'？此操作无法撤销。'))return;
 const token=pageToken,page=location.hash.split('/')[0];button.disabled=true;
 try{
  await removeItem(button.dataset.remove);
  if(pageToken!==token)return;
  notify('已从本机删除');
  if(page==='#detail')route('refs');else if(page==='#photo')route('album');else render();
 }catch{button.disabled=false;notify('删除失败，请重试');}
}
function help(){
 const secure=window.isSecureContext,standalone=window.matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
 app.innerHTML=subhead('使用说明','album')+'<section class="help-page"><h2>作品保存在哪里？</h2><p>照片在设备上处理。成片、参考图和拍摄计划保存在当前浏览器。清除网站数据会一并移除这些内容。</p>'+
 '<h2>怎么存进系统相册？</h2><p>打开「作品」中的照片。如果按钮显示「分享或存储照片」，可从系统分享菜单存储图像。如果显示「下载 JPEG」，请到浏览器的下载列表中打开文件。</p>'+
 '<h2>在 iPhone 上使用</h2><p>'+(standalone?'当前已从主屏幕打开。':secure?'在 Safari 分享菜单选择「添加到主屏幕」，下次可以直接从图标打开。':'当前局域网地址可使用系统相机和相册。通过可信 HTTPS 地址打开后，还可在网页内实时取景。')+
 '</p><h2>离线使用</h2><p data-cache-status>正在检查本机缓存…</p><p>离线时可按拍摄地估算晨昏时段。更新天气和搜索新地点需要联网。</p></section>';
 const status=app.querySelector('[data-cache-status]');
 if(!secure||!('caches' in window)){status.textContent='离线启动需要通过可信 HTTPS 地址在线打开并缓存一次。';return;}
 caches.keys().then(keys=>{status.textContent=keys.some(k=>k.startsWith('framecue-shell-'))&&navigator.serviceWorker?.controller?'离线资源已就绪，可取景、查看参考图和保存成片。':'请先保持联网，等待资源缓存完成后再次打开。';}).catch(()=>{status.textContent='浏览器暂时无法读取离线缓存。';});
}
async function render(restore=false,selected=null){
 const previous=shownPath,selectedKey=controlKey(selected);
 if(previous){
   positions.set(previous,window.scrollY);
   if(positions.size>60){
     const oldest=positions.keys().next().value;positions.delete(oldest);returnControls.delete(oldest);
   }
 }
 reviewHistory=null;
 const token=++pageToken;clean();clean=()=>{};currentPhoto=null;urls.forEach(URL.revokeObjectURL);urls=[];
 delete app.dataset.enter;
 const [page='home',rawId,origin]=location.hash.slice(1).split('/').filter(Boolean);
 let id=rawId;
 if(page==='scan'&&!id){
   id=newId();history.replaceState(history.state,'','#scan/'+id);
 }
 shownPath=location.hash.slice(1)||'home';
 const changed=previous!==shownPath;
 if(changed){dismissPreviousNotice(shownPath);window.scrollTo(0,0);}
 const scroll=restore||!changed?(positions.get(shownPath)||0):0;
 document.title=({home:'取个景',refs:'构图参考',album:'我的作品',timing:'拍摄时机',scan:'扫描取景',follow:'参考跟拍',detail:'构图参考',photo:'我的成片'}[page]||'取个景')+' · FrameCue';
 navBar(page);app.innerHTML='';
 try{
  if(page==='help')help();
  else if(page==='refs')await library(token);
  else if(page==='album')await album(token);
  else if(page==='timing'){let place;try{place=JSON.parse(localStorage.getItem('framecue-last-place'));}catch{}
   const ref=id?await findRef(id,token,origin):null;
   if(token!==pageToken)return;
   const refPath=ref?ref.id+(origin?'/'+origin:''):'';
   if(ref)navBar('timing',true);
   clean=mountPlanner(app,{
     initialPlace:place,reference:ref,
     onPlace:p=>{try{localStorage.setItem('framecue-last-place',JSON.stringify(p));}catch{}},
     onShowRef:()=>goBackTo('detail/'+refPath),
     onShoot:fieldAdvice=>route(ref?'follow/'+refPath:'scan',false,{fieldAdvice}),
     hasSavedPlan:(place,startAt)=>hasItem(planKey(place,startAt,ref?.id)),
     onSavePlan:async p=>{
       await saveItem({...p,kind:'plan',created:Date.now(),id:planKey(p.place,p.startAt,ref?.id),refId:ref?.id,refTitle:ref?.title,scanOrigin:origin});
       if(token===pageToken&&ref){albumFilter='plan';route('album');}
       notify('已保存到作品中的拍摄计划');
     }
   });
  }else if(page==='home'||page==='scan'||page==='follow'){
   const ref=page==='follow'?await findRef(id,token,origin):null;
   const restored=page==='scan'?await scanResults(id):[];
   if(token!==pageToken)return;
   if(page==='follow'&&!ref){notify('这张参考图已无法读取，请重新选取');route(origin?'scan/'+origin:'refs');return;}
   const scanId=page==='home'?newId():page==='scan'?id:origin;
   const fieldAdvice=history.state?.fieldAdvice;
   clean=mountCamera(app,{
     onReview:openReviewHistory,
     reference:ref,initialResults:restored,fieldAdvice,
     landing:page==='home'?references.find(ref=>ref.id==='layers-in-ice'):null,
     onStart:()=>{
       positions.set('home',window.scrollY);
       shownPath='scan/'+scanId;
       history.pushState({framecueFrom:'home'},'','#'+shownPath);
       document.title='扫描取景 · FrameCue';navBar('scan');window.scrollTo(0,0);
     },
     onResults:rows=>rememberScan(scanId,rows),
     onBack:()=>{
       const from=history.state?.framecueFrom;
       if(from==='album'||from==='timing'||from?.startsWith('timing/'))history.back();
       else goBackTo(page!=='follow'?'home':id.startsWith('candidate-')?'scan/'+origin:'detail/'+id+(origin?'/'+origin:''));
     },
     onPick:c=>route('follow/candidate-'+c.id+'/'+scanId,false,{fieldAdvice}),
     onExplore:r=>route('detail/'+r.id+'/'+scanId),
     onAlbum:id=>{albumFilter='photo';route('photo/'+id);}
   });
  }else if(page==='detail'){const r=await findRef(id,token,origin);if(token!==pageToken)return;if(r)detail(r,origin);else route('refs');}
  else if(page==='photo'){const x=await getItem(id);if(token!==pageToken)return;if(x?.kind==='photo')showPhoto(x);else route('album');}
  else route('home',true);
 }catch(e){if(token===pageToken)app.innerHTML='<div class="empty-state"><h2>暂时无法打开</h2><p>'+E(e.message)+'</p>'+goButton('home','回到取景','scan')+'</div>';}
 if(token!==pageToken)return;
 if(previous&&changed)app.dataset.enter=restore?'back':'forward';
 if(scroll)window.scrollTo(0,scroll);
 // A user may already have reached an asynchronous page's controls.
 if(!previous||document.activeElement!==document.body)return;
 let target=restoreControl(selectedKey||(restore?returnControls.get(shownPath):null));
 if(!target){
   target=app.querySelector('.detail-label h2')||[...app.querySelectorAll('h1,h2')].find(el=>el.getClientRects().length);
   if(target)target.tabIndex=-1;
 }
 target?.focus({preventScroll:true});
}
app.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
 if(b.dataset.look){chooseLook(b.dataset.look);return;}
 if(b.dataset.action==='save-look'){saveLook();return;}
 if(b.dataset.remove){deleteSelected(b);return;}
 if(b.dataset.go){
   if(b.hasAttribute('data-back'))goBackTo(b.dataset.go);
   else{
     const plan=b.closest('[data-field-title]');
     const fieldAdvice=plan?{title:plan.dataset.fieldTitle,hint:plan.dataset.fieldHint}:undefined;
     route(b.dataset.go,false,fieldAdvice?{fieldAdvice}:{});
   }
   return;
 }
 if(b.dataset.kind){albumFilter=b.dataset.kind;render(false,b);return;}
 if(b.dataset.action==='addref')app.querySelector('#ref-upload')?.click();
 if(b.dataset.action==='export')exportPhoto();
});
tabs.addEventListener('click',event=>{
 const a=event.target.closest('a[href^="#"]');
 if(!a||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 event.preventDefault();route(a.hash.slice(1));
});
window.addEventListener('hashchange',()=>render(true));
render();
if(expiredReviewHash)notify('预览未保存，请重新取景');
if(window.isSecureContext&&'serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});
