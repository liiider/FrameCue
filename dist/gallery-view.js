import {references} from './references.js';
import {categories} from './gallery-codec.js';
import {galleryState,galleryPhoto,isAvailable,isVisible,watchGallery,syncGallery} from './remote-gallery.js';
import {escapeText as esc,icon} from './ui.js';

const covers=['roof-alley','pink-canopy','shore-light','tea-lanterns','camera-pose','library-hall',
 'cup-light','red-corridor','glacier-lake','sunset-pier','street-portrait','layers-in-ice','lake-pavilion','winter-forest'];
const cover=id=>covers.includes(id)?covers.indexOf(id):covers.length;
const starter=[...references].sort((a,b)=>cover(a.id)-cover(b.id));
const size=36;
let chosen='全部',topic='',offset=0,localOnly=false;

// Within a topic, use a short window of similarly rated alternatives. A
// change of author or guide cannot push a weak photo ahead of an editor pick.
function spread(rows){
 const result=[];
 while(rows.length){
   const last=result.at(-1);
   let pick=0,high=-Infinity;
   for(let i=0;i<Math.min(rows.length,10);i++){
     const photo=rows[i];
     if(rows[0].weight-photo.weight>9)break;
     const sameAuthor=last?.author&&photo.author===last.author;
     const sameGuide=last?.guide&&photo.guide===last.guide;
     const score=photo.weight-(sameAuthor?6:0)-(sameGuide?4:0);
     if(score>high){pick=i;high=score;}
   }
   result.push(...rows.splice(pick,1));
 }
 return result.reverse();
}

// Give the first row a stable anchor, then mix subjects and categories.
// Photos from the same shoot or with the same framing should not form a wall.
export function sequence(photos,initial=''){
 const ordered=[...photos].sort((a,b)=>b.weight-a.weight||a.id.localeCompare(b.id));
 const themes=new Map();
 for(const photo of ordered){
   if(!themes.has(photo.topic))themes.set(photo.topic,[]);
   themes.get(photo.topic).push(photo);
 }
 for(const [key,rows] of themes)themes.set(key,spread(rows));
 const result=[];
 let last=initial;
 const seen=new Set(initial?[initial]:[]);
 while(result.length<photos.length){
   const layer=Array.from(themes.values()).map(rows=>rows.pop()).filter(Boolean);
   layer.sort((a,b)=>b.weight-a.weight||a.id.localeCompare(b.id));
   while(layer.length){
     let i=layer.findIndex(photo=>!seen.has(photo.category));
     if(i<0){
       seen.clear();
       i=layer.findIndex(photo=>photo.category!==last);
     }
     if(i<0)i=0;
     const [next]=layer.splice(i,1);
     last=next.category;seen.add(last);result.push(next);
   }
 }
 return result;
}

export function interleave(base,extension){
 if(!extension.length)return base;
 const remote=sequence(extension,base[0]?.category),combined=[];
 const stride=Math.max(2,Math.min(6,Math.round(remote.length/Math.max(1,base.length))));
 let i=0;
 for(const ref of base){
   combined.push(ref);
   for(let k=0;k<stride&&i<remote.length;k++)combined.push(remote[i++]);
 }
 return [...combined,...remote.slice(i)];
}

function observeImages(grid,photos){
 let alive=true;
 const urls=[];
 async function load(img){
   const ref=photos.get(img.dataset.remote);
   if(!ref)return;
   try{
     const blob=await galleryPhoto(ref,true);
     if(!alive||!img.isConnected)return;
     const url=URL.createObjectURL(blob);urls.push(url);
     img.src=url;
   }catch{
     if(alive&&img.isConnected)img.dispatchEvent(new Event('error'));
   }
 }
 const observer=new IntersectionObserver(entries=>{
   for(const item of entries)if(item.isIntersecting){
     observer.unobserve(item.target);load(item.target);
   }
 },{rootMargin:'200px 0px'});
 grid.querySelectorAll('img[data-remote]').forEach(img=>observer.observe(img));
 return ()=>{alive=false;observer.disconnect();urls.forEach(URL.revokeObjectURL);};
}

export function mountGallery(root,personal,tile,afterImport=false){
 if(afterImport){chosen='我导入的';topic='';offset=0;}
 const area=root.querySelector('.field-library-body');
 const filters=area.querySelector('.filter-row'),grid=area.querySelector('.reference-library');
 const status=area.querySelector('.gallery-count');
 const bar=area.querySelector('.gallery-tools'),footer=area.querySelector('.gallery-pages');
 const selector=area.querySelector('[data-subject]'),mode=area.querySelector('[data-local-only]');
 const sync=area.querySelector('[data-sync]'),hint=area.querySelector('[data-gallery-hint]');
 const choices=['全部',...categories];
 if(personal.length)choices.splice(1,0,'我导入的');
 if(!choices.includes(chosen)){chosen='全部';topic='';offset=0;}
 filters.innerHTML=choices.map(name=>'<button type="button" data-filter="'+esc(name)+'">'+
   esc(name==='我导入的'?'我的':name)+'</button>').join('');
 let detach=()=>{},lastState='';
 function paint(){
   const {online,rows,warning,storageWarning,busy,edition}=galleryState();
   const local=!online||localOnly;
   const all=local?rows.filter(isAvailable):rows;
   sync.disabled=busy;
   sync.setAttribute('aria-label',busy?'正在更新图库':'检查图库更新');
   sync.innerHTML=icon('refresh',17);
   mode.hidden=!online||!rows.length;
   mode.setAttribute('aria-pressed',String(localOnly));
   mode.textContent=localOnly?'显示全部':'离线可用';
   hint.textContent=storageWarning?'本机可用空间不足，部分参考图仅本次可用。':
     warning||(busy&&!edition?'正在检查新照片…':'');
   hint.hidden=!hint.textContent;
   const state=JSON.stringify([online,edition,chosen,localOnly,topic,offset,local?all.map(r=>r.id):null]);
   if(lastState===state)return;
   lastState=state;
   detach();
   for(const button of filters.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.filter===chosen));
   const accepts=ref=>chosen==='全部'||chosen===ref.category;
   const base=starter.filter(accepts),remote=all.filter(accepts);
   const topics=new Set([...base,...remote].map(r=>r.subject));
   if(!topics.has(topic))topic='';
   selector.hidden=chosen==='全部'||topics.size<2;
   selector.innerHTML='<option value="">全部题材</option>'+Array.from(topics).sort((a,b)=>a.localeCompare(b,'zh')).map(t=>
     '<option value="'+esc(t)+'">'+esc(t)+'</option>').join('');
   selector.value=topic;
   const selected=ref=>!topic||topic===ref.subject;
   const photos=[...interleave(base.filter(selected),remote.filter(selected)),...personal.filter(accepts)];
   const count=photos.length;
   const label=online&&!localOnly?'在线':'本机';
   status.textContent=(chosen==='我导入的'?'我导入的':label)+' · '+count+' 张';
   bar.dataset.online=String(online&&!localOnly);
   const limit=count<=72?72:size;
   if(offset>=count)offset=0;
   const page=photos.slice(offset,offset+limit);
   const columns=[[],[]],heights=[0,0];
   for(const ref of page){
     const i=heights[0]<=heights[1]?0:1;
     columns[i].push(tile(ref,columns[i].length<2));heights[i]+=1/ref.ratio+.58;
   }
   grid.innerHTML=columns.map(cards=>'<div class="reference-column">'+cards.join('')+'</div>').join('');
   detach=observeImages(grid,new Map(page.filter(isVisible).map(ref=>[ref.id,ref])));
   footer.hidden=count<=limit;
   footer.innerHTML='<button type="button" data-page="-1" '+(offset?'':'disabled')+'>'+icon('back',16)+'上一页</button>'+
     '<span>'+(Math.floor(offset/limit)+1)+' / '+Math.ceil(count/limit)+'</span>'+
     '<button type="button" data-page="1" '+(offset+limit>=count?'disabled':'')+'>下一页'+icon('chevron',16)+'</button>';
 }
 function resetPosition(){
   const scrolled=area.getBoundingClientRect().top<0;
   paint();
   if(scrolled)area.scrollIntoView();
 }
 filters.onclick=e=>{
   const name=e.target.closest('[data-filter]')?.dataset.filter;
   if(name&&chosen!==name){chosen=name;topic='';offset=0;resetPosition();}
 };
 selector.onchange=()=>{topic=selector.value;offset=0;resetPosition();};
 mode.onclick=()=>{localOnly=!localOnly;offset=0;resetPosition();};
 sync.onclick=async()=>{
   await syncGallery();
   if(area.isConnected&&galleryState().online&&grid.querySelector('.image-unavailable')){
     lastState='';paint();
   }
 };
 footer.onclick=e=>{
   const button=e.target.closest('[data-page]');
   if(!button||button.disabled)return;
   offset=Math.max(0,offset+size*Number(button.dataset.page));resetPosition();
   grid.querySelector('button')?.focus({preventScroll:true});
 };
 const unsubscribe=watchGallery(paint);
 paint();
 return ()=>{unsubscribe();detach();};
}
