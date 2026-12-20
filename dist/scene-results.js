import {escapeText as esc,icon} from './ui.js';
import {searchScenes} from './scene-search.js';
import {galleryState,watchGallery} from './remote-gallery.js';

const pending='正在本机查找相近的参考图…';

export function matchSlot(){
  return '<div class="scene-matches" aria-live="polite" aria-busy="true"><p>'+pending+'</p></div>';
}

function reason(hit){
  if(hit.scene>.92)return '画面高度相似';
  if(hit.structure>.56)return '明暗布局相近';
  if(hit.colour>.64)return '色调相近';
  return hit.distinctive>.42?'场景相近':'可借鉴的取景';
}

export function fillMatches(root,candidates,matches){
  const controller=new AbortController(),slots=root.querySelectorAll('.scene-matches');
  const localUrls=new Map();
  function matchButton(hit){
    const ref=hit.ref;
    if(ref.thumb&&!localUrls.has(ref.id))localUrls.set(ref.id,URL.createObjectURL(ref.thumb));
    matches.set(ref.id,ref);
    const src=localUrls.get(ref.id)||ref.src;
    const label=ref.kind==='ref'?'我导入的':ref.subject||ref.category;
    return '<button type="button" class="scene-match" data-match="'+esc(ref.id)+'">'+
      '<img src="'+esc(src)+'" alt=""><span><small>'+esc(label)+' · '+reason(hit)+'</small>'+
      '<strong>'+esc(ref.title)+'</strong>'+(ref.clue?'<span>'+esc(ref.clue)+'</span>':'')+'</span>'+icon('chevron',16)+'</button>';
  }
  function render(candidate,hits,warning,partial=false){
    const slot=slots[candidates.indexOf(candidate)];
    const note=warning&&!partial?'<p>'+esc(warning)+'</p>':'';
    if(slot.dataset.first&&slot.dataset.first===hits[0]?.ref.id){
      // Appending preserves the active control and any in-progress tap.
      slot.insertAdjacentHTML('beforeend',hits.slice(1).map(matchButton).join('')+note);
    }else{
      const content=hits.length?'<h3>相近参考</h3>'+hits.map(matchButton).join(''):
        '<p>图库里暂时没有足够相近的照片。可以直接采用上方构图，或补充现场素材。</p>';
      slot.innerHTML=content+note;
    }
    if(partial)slot.dataset.first=hits[0].ref.id;
    else delete slot.dataset.first;
    slot.setAttribute('aria-busy',String(partial));
  }
  // First launch can finish a local scan before the index arrives. Reuse
  // memoized descriptors, but never replace a card under the user's finger.
  let running=false,locked=false,failed=false,scanned=-1;
  const lock=()=>{locked=true;};
  for(const event of ['pointerdown','keydown','focusin'])root.addEventListener(event,lock,{signal:controller.signal});
  const refresh=()=>{
    if(running||locked||failed||controller.signal.aborted)return;
    const state=galleryState();
    const next=state.online?state.edition:state.busy?-1:0;
    if(next!==scanned&&next>=0)void search(next,true);
  };
  async function search(edition,background){
    running=true;
    scanned=edition;
    try{
      await searchScenes(candidates,controller.signal,(candidate,hits,warning,partial=false)=>{
        if(!controller.signal.aborted&&(!background||!locked&&!partial))render(candidate,hits,warning,partial);
      });
    }catch{
      failed=true;
      if(controller.signal.aborted||background)return;
      for(const slot of slots){
        if(slot.getAttribute('aria-busy')!=='true')continue;
        slot.innerHTML='<p>参考匹配暂不可用，仍可采用上方构图。</p><button class="text-link" data-c="retry-matches">重试匹配</button>';
        slot.setAttribute('aria-busy','false');
      }
    }finally{
      running=false;
      refresh();
    }
  }
  const unwatch=watchGallery(refresh),initial=galleryState();
  void search(initial.online?initial.edition:initial.busy?-1:0,false);
  return ()=>{
    unwatch();
    controller.abort();
    for(const url of localUrls.values())URL.revokeObjectURL(url);
    matches.clear();
  };
}
