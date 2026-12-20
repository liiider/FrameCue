const paths={
 refresh:'<path d="M20 11a8 8 0 1 0-2.3 6M20 4v7h-7"/>',
 logo:'<path d="M3 10V4h6m6 0h6v6M3 14v6h6m6 0h6v-6"/><path d="M8 15l4-7 4 7Z"/>',
 scan:'<path d="M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M7 12h10"/>',
 gallery:'<rect x="7" y="5" width="14" height="15" rx="2"/><path d="M4 16V4a2 2 0 0 1 2-2h10M8 16l4-4 2 2 2.5-3 3.5 4"/><circle cx="12" cy="9" r="1"/>',
 sun:'<circle cx="12" cy="12" r="4.2"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
 album:'<path d="M5 5h14M7 2.5h10"/><rect x="3" y="8" width="18" height="13" rx="3"/><path d="M7 17l3-3 2 2 3-4 3 5"/>',
 camera:'<path d="M3 7.5h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13" r="3.3"/>',
 back:'<path d="m14 5-7 7 7 7"/>',close:'<path d="m6 6 12 12M18 6 6 18"/>',
 grid:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18m6-18v18M3 9h18M3 15h18"/>',
 upload:'<path d="M12 15V3m-4 4 4-4 4 4M5 14v6h14v-6"/>',plus:'<path d="M12 4v16M4 12h16"/>',
 check:'<path d="m4 12 5 5L20 6"/>',book:'<path d="M5 3h14v18l-7-5-7 5Z"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
 down:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>', chevron:'<path d="m9 6 6 6-6 6"/>',
 photo:'<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="1.8"/><path d="m4 17 5-4 3 2 4-5 5 6"/>'
};
export function icon(name,size=22){return '<svg aria-hidden="true" viewBox="0 0 24 24" width="'+size+'" height="'+size+'" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+paths[name]+'</svg>';}
export function escapeText(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
let toastTimer, toastPath;
export function dismissPreviousNotice(path){
  if(!toastPath||toastPath===path)return;
  clearTimeout(toastTimer);
  const toast=document.getElementById('toast');
  toast.classList.remove('on');
  toast.textContent='';
  toastPath=null;
}
export function notify(message){
  // Actions such as saving a photo navigate synchronously. Its confirmation
  // belongs to the destination; later navigation should remove it immediately.
  queueMicrotask(()=>{
    const toast=document.getElementById('toast');
    clearTimeout(toastTimer);
    toastPath=globalThis.location?.hash.slice(1)||'home';
    toast.textContent=message;
    toast.classList.add('on');
    toastTimer=setTimeout(()=>{
      toast.classList.remove('on');
      toast.textContent='';
      toastPath=null;
    },3400);
  });
}
