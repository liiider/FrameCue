/** @type {[string,string,number,number,string,string][]} */
const locations = [
 ["成都","四川 · 中国",30.657,104.066,"Asia/Shanghai","chengdu"],["上海","上海 · 中国",31.230,121.474,"Asia/Shanghai","shanghai"],["北京","北京 · 中国",39.904,116.407,"Asia/Shanghai","beijing"],
 ["东京","日本",35.68,139.76,"Asia/Tokyo","tokyo"],["巴黎","法国",48.857,2.352,"Europe/Paris","paris"],["纽约","美国",40.713,-74.006,"America/New_York","new york"],
 ["杭州","浙江 · 中国",30.274,120.155,"Asia/Shanghai","hangzhou"],["广州","广东 · 中国",23.13,113.264,"Asia/Shanghai","guangzhou"],["重庆","重庆 · 中国",29.563,106.552,"Asia/Shanghai","chongqing"],
 ["香港","中国",22.319,114.169,"Asia/Hong_Kong","hong kong"],["新加坡","新加坡",1.352,103.82,"Asia/Singapore","singapore"],["成都九眼桥","四川 · 中国",30.638,104.097,"Asia/Shanghai","jiuyan bridge"],
 ["上海外滩","上海 · 中国",31.241,121.491,"Asia/Shanghai","the bund"],["北京景山","北京 · 中国",39.925,116.397,"Asia/Shanghai","jingshan"],["伦敦","英国",51.507,-0.128,"Europe/London","london"],
 ["京都","日本",35.012,135.768,"Asia/Tokyo","kyoto"],["悉尼","澳大利亚",-33.869,151.209,"Australia/Sydney","sydney"],["深圳","广东 · 中国",22.543,114.058,"Asia/Shanghai","shenzhen"],
];
const cities=locations.map(([name,region,lat,lon,timezone,alias]) => ({name,region,lat,lon,timezone,alias}));
const radians = Math.PI / 180, minute = 60000, dayMs = 86400000;
const formats = new Map();
function formatter(tz) {
  if (!formats.has(tz)) formats.set(tz, new Intl.DateTimeFormat("sv-SE",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}));
  return formats.get(tz);
}
function local(ms,tz) {
  const parts=Object.fromEntries(formatter(tz).formatToParts(ms).map(p=>[p.type,p.value]));
  return parts.year+"-"+parts.month+"-"+parts.day+"T"+parts.hour+":"+parts.minute;
}
function clock(ms,tz) { return local(ms,tz).slice(11,16); }
function addDay(date,i) { return new Date(Date.parse(date+"T12:00:00Z")+i*dayMs).toISOString().slice(0,10); }
function boundary(date,tz) {
  let lo=Date.parse(date+"T00:00:00Z")-16*3600000, hi=lo+34*3600000;
  while (hi-lo>minute) { const m=Math.floor((hi+lo)/2/minute)*minute; if(local(m,tz).slice(0,10)<date) lo=m; else hi=m; }
  return hi;
}
// Solar declination and equation of time from the low-order solar ephemeris (UTC).
function solar(ms,place) {
  const n=ms/dayMs-10957.5, g=(357.529+.98560028*n)*radians, L=(280.459+.98564736*n)*radians;
  const lambda=L+(1.915*Math.sin(g)+.020*Math.sin(2*g))*radians, e=(23.439-.00000036*n)*radians;
  const rightAsc=Math.atan2(Math.cos(e)*Math.sin(lambda),Math.cos(lambda))/radians, dec=Math.asin(Math.sin(e)*Math.sin(lambda));
  const eq=((L/radians-rightAsc+540)%360+360)%360-180;
  const hour=((ms/dayMs-Math.floor(ms/dayMs))*360+place.lon+eq-180)*radians, lat=place.lat*radians;
  const height=Math.asin(Math.sin(lat)*Math.sin(dec)+Math.cos(lat)*Math.cos(dec)*Math.cos(hour))/radians;
  const azimuth=(Math.atan2(Math.sin(hour),Math.cos(hour)*Math.sin(lat)-Math.tan(dec)*Math.cos(lat))/radians+180+360)%360;
  return {height,azimuth};
}
const kinds=[
 {id:"dawn",title:"清晨蓝调",short:"晨间蓝调",tone:"blue",start:"up-6",end:"up-4",tip:"对准城市灯与天空交界处，保留一部分暗部。"},
 {id:"sunrise",title:"日出金光",short:"日出金光",tone:"gold",start:"up-0.833",end:"up6",tip:"把主体放在斜射光里，沿侧光方向寻找纹理和轮廓。"},
 {id:"sunset",title:"日落金光",short:"日落金光",tone:"gold",start:"down6",end:"down-0.833",tip:"让太阳靠近画面边缘，利用长影把视线引向主体。"},
 {id:"dusk",title:"傍晚蓝调",short:"傍晚蓝调",tone:"blue",start:"down-4",end:"down-6",tip:"在天空与灯光亮度接近时拍摄，保留天际线的层次。"},
];
function sunDay(date,place) {
  const from=boundary(date,place.timezone), to=boundary(addDay(date,1),place.timezone);
  let prior=from, priorH=solar(prior,place).height;
  const crossings={}; const points=[{t:prior,h:priorH}];
  for(let end=from+10*minute;end<=to+10*minute;end+=10*minute) {
    const t=Math.min(to,end), h=solar(t,place).height;
    for(const level of [-6,-4,-.833,6]) {
      if((priorH<level)!==(h<level)) {
        let a=prior,b=t;
        for(let k=0;k<12;k++){const m=(a+b)/2;if((solar(m,place).height<level)===(priorH<level))a=m;else b=m;}
        crossings[(h>priorH?"up":"down")+level]=Math.round((a+b)/2/minute)*minute;
      }
    }
    points.push({t,h}); if(t>=to)break; prior=t; priorH=h;
  }
  const windows=kinds.map(k=>({...k,from:crossings[k.start],to:crossings[k.end]})).filter(w=>w.from!=null&&w.to>w.from);
  return {date,from,to,points,windows,rise:crossings["up-0.833"],set:crossings["down-0.833"]};
}
const directions=["北","东北","东","东南","南","西南","西","西北"];
function escape(s) { return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function weatherText(code) {
  if(code==null)return "暂无天气";
  if(code===0)return "晴"; if(code===1)return "大部晴朗"; if(code===2)return "局部多云"; if(code===3)return "阴天";
  if(code<50)return "有雾"; if(code<60)return "毛毛雨"; if(code<70)return "有雨"; if(code<80)return "降雪"; if(code<85)return "阵雨"; if(code<90)return "阵雪"; return "雷雨";
}
function hourAt(data,ms,tz) {
  const times=data?.hourly?.time;
  if(!Array.isArray(times)||!times.length)return null;
  let idx;
  if(typeof times[0]==="number"){
    // Unix timestamps also distinguish the two occurrences of a repeated DST hour.
    const seconds=ms/1000;
    let lo=0,hi=times.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(times[mid]<=seconds)lo=mid+1;else hi=mid;}
    idx=lo-1;
    if(idx<0||seconds-times[idx]>=3600)return null;
  }else{
    idx=times.indexOf(local(ms,tz).slice(0,13)+":00");
    if(idx<0)return null;
  }
  const h=data.hourly;
  const result={cloud:h.cloud_cover?.[idx],rain:h.precipitation_probability?.[idx],temp:h.temperature_2m?.[idx],code:h.weather_code?.[idx],wind:h.wind_speed_10m?.[idx]};
  return Object.values(result).some(Number.isFinite)?result:null;
}
function windowScore(w,data,tz) {
  const h=hourAt(data,(w.from+w.to)/2,tz);
  if(!h || !Number.isFinite(h.rain) || !Number.isFinite(h.cloud))return null;
  // Favor low rain risk and broken cloud for golden light; blue hour tolerates more cloud.
  return Math.round(100-h.rain*.66-Math.abs(h.cloud-(w.tone==="gold"?30:42))*.37-Math.min(12,Math.max(0,(h.wind??0)-20)*.35));
}
function chooseWindow(days,data,tz,now=Date.now(),preferredWindow) {
  const available=days.flatMap(d=>d.windows.map(w=>({day:d,window:w,score:windowScore(w,data,tz)}))).filter(x=>x.window.to>now);
  const matching=available.filter(entry=>entry.window.id===preferredWindow);
  const pool=matching.length?matching:available;
  return pool.sort((a,b)=>Number(b.score!==null)-Number(a.score!==null)||(b.score??0)-(a.score??0)||a.window.from-b.window.from)[0];
}
function readable(value,unit="") { return Number.isFinite(value)?Math.round(value)+unit:"—"; }
function validPlace(p) {
  if(!p||!Number.isFinite(p.lat)||!Number.isFinite(p.lon)||Math.abs(p.lat)>90||Math.abs(p.lon)>180||!p.name||!p.timezone)return false;
  try{formatter(p.timezone);return true;}catch{return false;}
}
function getStore(key) { try{return JSON.parse(localStorage.getItem(key));}catch{return null;} }
function setStore(key,data) { try{localStorage.setItem(key,JSON.stringify(data));}catch{} }
function usableForecast(data,now=Date.now()){
  const time=data?.hourly?.time;
  if(!Array.isArray(time)||!time.length||!Number.isFinite(data.fetchedAt))return false;
  if(data.fetchedAt>now+minute||now-data.fetchedAt>=dayMs)return false;
  if(!Number.isFinite(time[0])&&!(typeof time[0]==="string"&&/^\d{4}-\d{2}-\d{2}T\d\d:\d\d/.test(time[0])))return false;
  if(typeof data.timezone!=="string")return false;
  try{formatter(data.timezone);return true;}catch{return false;}
}
function cacheKey(p){return "framecue-weather:"+p.lat.toFixed(3)+","+p.lon.toFixed(3);}
function placeId(p){return p.lat.toFixed(3)+","+p.lon.toFixed(3);}
const iconPaths={
 pin:'<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.5"/>',
 search:'<circle cx="10" cy="10" r="6.2"/><path d="m15 15 5 5"/>',
 locate:'<path d="m4 10 15-6-6 15-2.7-6.3Z"/>',
 down:'<path d="m7 10 5 5 5-5"/>',
 sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
 moon:'<path d="M19.7 14A8 8 0 0 1 10 4.3 8 8 0 1 0 19.7 14Z"/>',
 mark:'<path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-4Z"/>',
 camera:'<path d="M3 7h4l2-3h6l2 3h4v13H3Z"/><circle cx="12" cy="13" r="3.5"/>',
 check:'<path d="m4 12 5 5 11-11"/>',
};
const icon=k=>'<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+iconPaths[k]+'</svg>';
function weekday(date){return ["周日","周一","周二","周三","周四","周五","周六"][new Date(date+"T12:00Z").getUTCDay()];}
function condition(h) {
  if(!h||!Number.isFinite(h.rain)&&!Number.isFinite(h.cloud))return "该时段的云量与降水资料暂缺";
  if((h.rain??0)>=65)return "降水概率较高，优先寻找有遮挡的机位";
  if((h.cloud??0)>=80)return "云层较厚，留意建筑和人像的柔和漫射光";
  if((h.rain??0)>=35)return "可能有阵雨，留意倒影与雨后光线";
  if((h.cloud??100)<=15)return "天空较晴朗，适合寻找轮廓光";
  return Number.isFinite(h.cloud)?"可留意云隙透光的时刻":"云量待更新，出发前再看现场光线";
}
function shootingSetup(height,h) {
  const night=height < -6, twilight=!night&&height < -.833, lowSun=!twilight&&!night&&height<=6;
  const phase=night?"夜间":twilight?"暮光":lowSun?"低角度阳光":"日间";
  const code=h?.code, snow=[71,73,75,77,85,86].includes(code);
  const rain=Number.isFinite(code)&&code>=51&&!snow;
  const risky=Number.isFinite(h?.rain)&&h.rain>=65;
  const mist=[45,48].includes(code), cloudy=code===3||h?.cloud>=80;
  const known=Number.isFinite(code)||Number.isFinite(h?.cloud);
  let scene=night?"找一处有稳定光源的街角或橱窗。":twilight?"留意亮起的路灯与尚有颜色的天空。":lowSun?"沿侧光方向看主体边缘和地面的长影。":"先沿阴影边缘走几步，观察主体与背景的明暗差。";
  let exposure="从 0 EV 起，点按主体；天空发白再向下拖动小太阳。";
  if(snow){scene="用暗色主体衬雪景，留住白雪上的纹理。";exposure="从 0 EV 起；雪面发灰时略提亮，白色纹理要能看见。";}
  else if(rain||risky){scene=rain?"预报有降水，可拍屋檐或湿地反光。":"降水概率较高，准备一处有遮挡的机位。";exposure="从 0 EV 起；湿地反光过亮时，试降约 0.3 EV。";}
  else if(mist){scene=night||twilight?"用近处轮廓衬远灯，留意雾中散开的灯光。":"用近处轮廓衬远景，雾里可能看不到太阳。";}
  else if(cloudy){scene=night||twilight?"云层较厚，靠近路灯或橱窗，观察环境光映亮的主体。":"云层较厚，先拍柔光人像或建筑纹理，有云隙再等直射光。";}
  else if(night||twilight||lowSun){exposure="点按要保留的亮部，从 0 EV 起；仍过亮时试降约 0.3 EV。";}
  if(!known&&!risky){scene+=" 云量待现场确认。";}
  const steady=night||twilight?"静物靠稳手机，有夜间模式提示再使用；行人尽量选亮处。":h?.wind>=25?"用双手夹稳手机，借固定支撑，等阵风过去再拍。":"双手持稳，肘部贴身，按下后稍停再移动。";
  const manual=night||twilight?"有固定支撑的静物可从 1/4 秒试拍。要拍清走动的人，先找亮处，再试 1/250 秒。":"手持静物可从 1/60 秒试，走动的人可从 1/250 秒试。";
  return {phase,scene,lens:"先用 1× 主摄，移动站位取景。",exposure,steady,manual,knownSky:known,obscured:rain||risky||mist||cloudy||snow};
}
function windowAdvice(w,setup) {
  if(!w||setup.obscured)return setup.scene;
  if(!setup.knownSky&&w.tone==="gold")return "如果现场能见到斜射光，"+w.tip;
  return w.tip;
}
async function requestJSON(url,signal) {
  const request=new AbortController(),abort=()=>request.abort();
  if(signal.aborted)abort();else signal.addEventListener("abort",abort,{once:true});
  const timeout=setTimeout(abort,10000);
  try{
    const r=await fetch(url,{signal:request.signal,headers:{Accept:"application/json"}});
    if(!r.ok)throw new Error("unavailable");
    return await r.json();
  }finally{
    clearTimeout(timeout);signal.removeEventListener("abort",abort);
  }
}
function plot(canvas,day,win,tz){
  if(!canvas||!canvas.clientWidth)return;
  const w=Math.max(220,canvas.clientWidth),h=96,dpr=Math.min(window.devicePixelRatio||1,2);
  canvas.width=w*dpr;canvas.height=h*dpr;
  const c=canvas.getContext("2d");if(!c)return;c.scale(dpr,dpr);
  const min=Math.min(...day.points.map(p=>p.h),-12),max=Math.max(...day.points.map(p=>p.h),10);
  const x=t=>3+(w-6)*(t-day.from)/(day.to-day.from),y=v=>8+(h-16)*(1-(v-min)/(max-min));
  const horizon=y(0);
  c.setLineDash([3,4]); c.strokeStyle="#a6aba2";c.beginPath();c.moveTo(0,horizon);c.lineTo(w,horizon);c.stroke();c.setLineDash([]);
  if(win){c.fillStyle="rgba(181,133,57,.14)"; c.fillRect(x(win.from),0,Math.max(4,x(win.to)-x(win.from)),h);}
  c.lineWidth=2;c.strokeStyle="#a87531";c.beginPath();day.points.forEach((p,i)=>i?c.lineTo(x(p.t),y(p.h)):c.moveTo(x(p.t),y(p.h)));c.stroke();
  if(win){const mid=(win.from+win.to)/2,p=day.points.reduce((a,b)=>Math.abs(b.t-mid)<Math.abs(a.t-mid)?b:a);c.fillStyle="#825a26";c.beginPath();c.arc(x(mid),y(p.h),4.5,0,Math.PI*2);c.fill();}
  c.font="10px system-ui"; c.fillStyle="#566259";c.fillText("地平线",3,Math.min(h-2,Math.max(10,horizon-5)));
  canvas.setAttribute("aria-label","太阳高度曲线。日出 "+(day.rise?clock(day.rise,tz):"无")+"，日落 "+(day.set?clock(day.set,tz):"无"));
}
export {boundary, sunDay, hourAt, chooseWindow, usableForecast, shootingSetup};

export function mountPlanner(root,{onSavePlan=null,hasSavedPlan=null,onShoot=null,onPlace=null,initialPlace=null,reference=null,onShowRef=null}={}) {
  let examplePlace=!validPlace(initialPlace);
  let place=examplePlace?cities[0]:{...initialPlace};
  let days=[], data=null, status="loading", selectedDay=0, selectedId=null, manual=false, visible=true, searchOpen=false;
  let selectedSaved=new Set(),busy=false, searchTask, weatherTask, timer, searchText="", geoPending=false, searchNotice="", searchList=cities.slice(0,6), resize;
  let timeZoneEstimated=Boolean(place.timezoneEstimated),geoRequest=0,lastAttempt=0;
  const checkedSaved=new Set();
  let adviceScope="window",currentCue=null;
  root.innerHTML='<div class="fc-plan"><header class="fp-header">'+(reference?'<button type="button" class="round" aria-label="返回参考图" data-act="reference">‹</button>':'')+'<h1>拍摄时机</h1><button class="fp-place" type="button" data-act="search">'+icon("pin")+'<span></span>'+icon("down")+'</button></header>'+(reference?'<div class="plan-reference"><img alt="" src="'+escape(reference.src)+'"><span><small>跟拍参考</small><strong>'+escape(reference.title)+'</strong></span></div>':'')+'<div class="fp-content"></div><div class="fp-overlay" hidden></div><p class="fp-live" role="status" aria-live="polite"></p></div>';
  const shell=root.querySelector(".fc-plan"),content=shell.querySelector(".fp-content"),overlay=shell.querySelector(".fp-overlay");
  const announce=msg=>{shell.querySelector(".fp-live").textContent=msg;};
  function rebuildDays(keepSelection=false) {
    const previous=keepSelection&&manual?days[selectedDay]?.date:null;
    const today=local(Date.now(),place.timezone).slice(0,10);
    days=Array.from({length:5},(_,i)=>sunDay(addDay(today,i),place));
    if(previous){
      const index=days.findIndex(d=>d.date===previous);
      if(index>=0)selectedDay=index;else{manual=false;selectedDay=0;selectedId=null;}
    }
  }
  function savedKey(w) { return placeId(place)+"|"+w.from; }
  function checkSaved(w) {
    if(!hasSavedPlan||!w)return;
    const id=savedKey(w);
    if(checkedSaved.has(id))return;
    checkedSaved.add(id);
    const savedPlace={...place};
    Promise.resolve().then(()=>hasSavedPlan(savedPlace,new Date(w.from).toISOString())).then(found=>{
      if(found&&visible){selectedSaved.add(id);refresh();}
    }).catch(()=>checkedSaved.delete(id));
  }
  const recommendation=()=>chooseWindow(days,data,place.timezone,Date.now(),reference?.preferredWindow);
  function chooseDefault() {
    const best=recommendation();
    selectedDay=best?days.indexOf(best.day):0;
    selectedId=best?.window.id??days[selectedDay].windows[0]?.id;
  }
  function refresh() {
    if(!visible)return;
    const d=days[selectedDay],w=d.windows.find(x=>x.id===selectedId)||d.windows[0];
    shell.querySelector(".fp-place span").textContent=examplePlace?place.name+" · 示例":place.name;
    const tz=place.timezone, best=recommendation();
    const mid=w?(w.from+w.to)/2:d.from;
    const h=w?hourAt(data,mid,tz):null;
    const now=Date.now();
    const nowHour=hourAt(data,now,tz);
    const current=status==="fresh"&&now-(data?.fetchedAt??0)<60*minute?data?.current:null;
    const planKey=w?savedKey(w):"";
    checkSaved(w);
    const selectedRecommended=best?.day.date===d.date&&best.window.id===w?.id;
    const sourceText=status==="fresh"?"Open-Meteo 预报":status==="cached"?"上次缓存的预报":status==="loading"?"正在获取天气":"天气暂不可用";
    const dataTime=data?.fetchedAt?clock(data.fetchedAt,tz):null;
    const dayName=selectedDay===0?"今天":selectedDay===1?"明天":weekday(d.date);
    const shortDate=d.date.slice(5).replace("-","/");
    const localHeading=local(now,tz).slice(11,16)+" 当地时间"+(timeZoneEstimated?"（采用设备时区）":"");
    const currentText=current?weatherText(current.weather_code)+" · "+readable(current.temperature_2m,"°C"):nowHour?(status==="cached"?"缓存预报 · ":"逐时预报 · ")+weatherText(nowHour.code)+" · "+readable(nowHour.temp,"°C"):sourceText;
    const ended=w&&w.to<=now;
    const saveText=selectedSaved.has(planKey)?"已保存计划":ended?"时段已结束":busy?"正在保存…":examplePlace?"保存"+place.name+"的计划":"保存拍摄计划";
    const chartLabels='<div class="fp-chart-labels"><span>'+clock(d.from,tz)+'</span><span>'+clock((d.from+d.to)/2,tz)+'</span><span>24:00</span></div>';
    const options=d.windows.map(o=>{
      const selected=o.id===w?.id, v=hourAt(data,(o.from+o.to)/2,tz);
      return '<button type="button" class="fp-window'+(selected?' fp-on':'')+'" data-window="'+o.id+'" aria-pressed="'+selected+'"><span class="fp-light-icon '+o.tone+'">'+icon(o.tone==="gold"?"sun":"moon")+'</span><span class="fp-window-info"><strong>'+o.title+'</strong><small>'+clock(o.from,tz)+' – '+clock(o.to,tz)+(o.to<=now?' · 已结束':'')+'</small></span><span class="fp-window-weather">'+(v?escape(weatherText(v.code)):"")+'</span><span class="fp-circle">'+(selected?icon("check"):"")+'</span></button>';
    }).join("");
    const showNow=adviceScope==="now";
    const sample=showNow?now:mid, sun=solar(sample,place);
    let conditions=showNow?nowHour:h;
    if(showNow&&current){
      conditions={...nowHour,cloud:current.cloud_cover??nowHour?.cloud,code:current.weather_code??nowHour?.code,
        wind:current.wind_speed_10m??nowHour?.wind,temp:current.temperature_2m??nowHour?.temp};
    }
    const setup=shootingSetup(sun.height,conditions);
    const aperture=reference?.category==="人像"?"人像可从 f/2.8–4 试拍。":"静物或风景可从 f/5.6–8 试拍。";
    const source=conditions?(status==="cached"?"缓存预报":showNow&&current?"当前天气与逐时预报":"逐时预报"):"仅按太阳位置估算";
    const advice=showNow?setup.scene:windowAdvice(w,setup);
    if(showNow)currentCue={title:place.name+" · "+setup.phase,hint:advice};
    const az=Math.round(sun.azimuth)%360;
    const azimuthText=sun.height>=-6?"太阳在"+directions[Math.round(az/45)%8]+"方 · "+az+"°":"太阳已在地平线下";
    const values=[["降水概率",conditions?.rain,"%"],["云量",conditions?.cloud,"%"],["风速",conditions?.wind," km/h"],["气温",conditions?.temp,"°C"]]
      .filter(([,value])=>Number.isFinite(value));
    const weatherSummary=values.filter(([name])=>name==="降水概率"||name==="云量").map(([name,value,unit])=>name+" "+readable(value,unit)).join(" · ");
    const forecastLine=[source,weatherSummary].filter(Boolean).join(" · ");
    const openPanels=new Set(Array.from(content.querySelectorAll?.("details[open]")||[],panel=>panel.dataset.panel));
    const panel=(id,label,body)=>'<details class="fp-detail" data-panel="'+id+'" '+(openPanels.has(id)?'open':'')+'><summary>'+label+'</summary><div class="fp-detail-body">'+body+'</div></details>';
    const switcher='<div class="fp-scope" role="group" aria-label="拍摄时机"><button type="button" data-scope="window" aria-pressed="'+!showNow+'">选拍摄时间</button><button type="button" data-scope="now" aria-pressed="'+showNow+'">此刻怎么拍</button></div>';
    const focused=content.contains?.(document.activeElement)?document.activeElement:null;
    const datebar='<div class="fp-datebar" aria-label="目的地当地日期">'+days.map((one,i)=>'<button type="button" data-day="'+i+'" aria-pressed="'+(selectedDay===i)+'"><strong>'+(i===0?'今天':i===1?'明天':weekday(one.date))+'</strong><small>'+one.date.slice(5).replace("-","/")+'</small></button>').join("")+'</div>';
    const lightDirection=w?(w.id==="dawn"?"晨光方向":w.id==="dusk"?"暮光方向":"太阳方向")+" "+directions[Math.round(az/45)%8]+" · "+az+"°":"";
    const weatherRows=values.map(([name,value,unit])=>'<div><dt>'+name+'</dt><dd>'+readable(value,unit)+'</dd></div>').join("");
    const settings=panel("settings","镜头与曝光建议",'<dl class="fp-settings"><div><dt>镜头</dt><dd>'+escape(setup.lens)+'</dd></div><div><dt>曝光</dt><dd>'+escape(setup.exposure)+'</dd></div><div><dt>持机</dt><dd>'+escape(setup.steady)+'</dd></div></dl><h3>手动相机的快门起点</h3><p>'+aperture+escape(setup.manual)+' ISO 可先用自动。</p>');
    const weatherNotes=(dataTime?sourceText+" · "+local(data.fetchedAt,tz).slice(5,10)+" "+dataTime+" 更新。":status==="loading"?"正在获取逐时预报。":"逐时预报暂不可用，光线时段按太阳位置估算。");
    const weatherPanel=panel("weather","天气详情",'<p>'+escape(weatherNotes)+'</p>'+(weatherRows?'<dl class="fp-settings">'+weatherRows+'</dl>':'')+'<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo 天气预报</a>'+((status==="offline"||status==="cached")?' <button class="fp-retry" type="button" data-act="retry">重试天气</button>':''));
    const solarPanel=panel("solar","日出、日落与太阳轨迹",'<p>'+escape(lightDirection)+'</p><div class="fp-sunfacts"><span>日出 <b>'+(d.rise?clock(d.rise,tz):"—")+'</b></span><span>日落 <b>'+(d.set?clock(d.set,tz):"—")+'</b></span></div><canvas class="fp-chart" role="img"></canvas>'+chartLabels+'<p>时刻按当地经纬度推算；山体和建筑会遮挡低角度阳光。</p>');
    const selection=!w?"":ended?"已结束":w.from<=now?"进行中":reference?.preferredWindow===w.id?"参考图对应的光线":!manual&&selectedRecommended?(best.score==null?"最近的光线时段":"按预报筛选"):"";
    const dayLabel=dayName+" · "+shortDate+(timeZoneEstimated?" · 采用设备时区":"");
    const save=w?'<button type="button" class="fp-primary" data-act="save" '+(busy||ended||selectedSaved.has(planKey)?'disabled':'')+'>'+icon(selectedSaved.has(planKey)?"check":"mark")+escape(saveText)+'</button>':'';
    const nowCard='<section class="fp-card"><p class="fp-meta">'+escape(localHeading)+' · '+escape(currentText)+'</p><h2>'+escape(setup.phase)+'</h2><p class="fp-reason">'+escape(advice)+'</p><p class="fp-evidence">'+escape(azimuthText)+' · '+escape(source)+'</p><button type="button" class="fp-primary" data-act="shoot">'+icon("camera")+(reference?'按这张跟拍':'现场取景')+'</button></section>';
    let windowCard='<section class="fp-card"><p class="fp-meta">'+escape(dayLabel)+'</p><h2>当天没有晨昏时段</h2><p class="fp-reason">可换个日期或地点，查看其他拍摄时机。</p></section>';
    if(w){
      windowCard='<section class="fp-card"><p class="fp-meta">'+escape(dayLabel)+(selection?' · '+escape(selection):'')+'</p><h2>'+escape(w.title)+'</h2><p class="fp-time">'+clock(w.from,tz)+'<span>–</span>'+clock(w.to,tz)+'</p><p class="fp-reason">'+escape(advice)+'</p><p class="fp-evidence">'+escape(forecastLine)+'</p>'+save+'</section>';
    }
    const choices='<section class="fp-section"><h2>比较拍摄时段</h2>'+datebar+'<div class="fp-window-list">'+(options||'<p>当天没有完整的晨昏时段。</p>')+'</div></section>';
    content.innerHTML=switcher+(showNow?nowCard+settings+weatherPanel:windowCard+choices+(w?settings:'')+solarPanel+weatherPanel);
    if(focused){
      const attr=['data-day','data-window','data-scope','data-act'].find(name=>focused.hasAttribute(name));
      const next=attr?Array.from(content.querySelectorAll('['+attr+']')).find(el=>el.getAttribute(attr)===focused.getAttribute(attr)):null;
      const panelId=focused.matches('summary')?focused.parentElement.dataset.panel:null;
      (next||(panelId?content.querySelector('[data-panel="'+panelId+'"] > summary'):null))?.focus({preventScroll:true});
    }
    plot(content.querySelector("canvas"),d,w,tz);
  }
  function openSearch() {
    searchOpen=true; searchText=""; searchList=cities.slice(0,6); searchNotice="常用地点"; geoPending=false;
    overlay.hidden=false; overlay.innerHTML='<section class="fp-sheet" role="dialog" aria-modal="true" aria-labelledby="fp-search-title"><div class="fp-sheet-header"><h2 id="fp-search-title">选择拍摄地点</h2><button type="button" data-act="close">完成</button></div><form class="fp-form">'+icon("search")+'<input type="search" aria-label="搜索城市或地区" placeholder="搜索城市或地区" maxlength="80" autocomplete="off" enterkeyhint="search"></form>'+(window.isSecureContext&&navigator.geolocation?'<button class="fp-locate" type="button" data-act="locate">'+icon('locate')+'使用当前位置</button>':'')+'<p class="fp-search-label" role="status"></p><div class="fp-search-results"></div></section>';
    listResults(); overlay.querySelector("input").focus();
  }
  function closeSearch() {
    if(!searchOpen)return;
    searchOpen=false; geoRequest++;geoPending=false;overlay.hidden=true; overlay.innerHTML=""; searchTask?.abort(); clearTimeout(timer);
    shell.querySelector(".fp-place")?.focus();
  }
  function listResults() {
    if(!searchOpen)return;
    overlay.querySelector(".fp-search-label").textContent=searchNotice;
    const locationButton=overlay.querySelector(".fp-locate");
    if(locationButton)locationButton.disabled=geoPending;
    overlay.querySelector(".fp-search-results").innerHTML=searchList.map((p,i)=>'<button type="button" data-place="'+i+'">'+icon("pin")+'<span><strong>'+escape(p.name)+'</strong><small>'+escape(p.region||p.timezone||"")+'</small></span></button>').join("");
  }
  async function search(q) {
    searchTask?.abort(); const ctrl=new AbortController(); searchTask=ctrl;
    const term=q.trim().toLowerCase();
    const offline=cities.filter(p=>(p.name+" "+p.alias+" "+p.region).toLowerCase().includes(term));
    searchList=term?offline:cities.slice(0,6); searchNotice=term?"正在搜索…":"常用地点"; listResults(); if(!term)return;
    try{
      const found=await requestJSON("/api/places?q="+encodeURIComponent(q),ctrl.signal);
      if(!Array.isArray(found.places))throw Error();
      if(ctrl.signal.aborted||!visible||q!==searchText||!searchOpen)return;
      const unique=new Map(); for(const p of [...offline,...found.places]) if(validPlace(p))unique.set(placeId(p),p);
      searchList=[...unique.values()].slice(0,12); searchNotice=searchList.length?"搜索结果":"没有找到该地点，可输入附近的城市";
    }catch{
      if(ctrl.signal.aborted||!visible||q!==searchText||!searchOpen)return;
      searchNotice=offline.length?"常用地点 · 在线搜索暂不可用":"在线搜索暂不可用，可尝试成都、北京、上海等常用地点";
    }finally{if(!ctrl.signal.aborted&&q===searchText)listResults();}
  }
  function applyTimezone(zone) {
    if(!zone||!validPlace({...place,timezone:zone}))return;
    if(zone===place.timezone&&!timeZoneEstimated)return;
    const changed=zone!==place.timezone;
    place={...place,timezone:zone,timezoneEstimated:false};timeZoneEstimated=false;
    if(!examplePlace)onPlace?.(place);
    if(changed)rebuildDays(true);
  }
  async function loadWeather() {
    weatherTask?.abort(); const ctrl=new AbortController(); weatherTask=ctrl;
    const key=cacheKey(place),cached=getStore(key);
    lastAttempt=Date.now();
    const usable=usableForecast(cached);
    data=usable?cached:null; status=usable?"cached":"loading";
    if(data)applyTimezone(data.timezone);
    if(!manual)chooseDefault();refresh();
    try{
      const fresh=await requestJSON("/api/weather?lat="+place.lat.toFixed(3)+"&lon="+place.lon.toFixed(3)+"&timeformat=unixtime",ctrl.signal);
      if(ctrl.signal.aborted||!visible)return;
      if(!usableForecast(fresh)||!validPlace({...place,timezone:fresh.timezone}))throw Error();
      data=fresh; status="fresh";setStore(key,fresh);
      applyTimezone(fresh.timezone);
      if(!manual)chooseDefault(); refresh();
    }catch{if(!ctrl.signal.aborted&&visible){status=data?"cached":"offline";refresh();}}
  }
  function setPlace(p,estimated=false) {
    examplePlace=false;place={...p,timezoneEstimated:estimated};onPlace?.(place);timeZoneEstimated=estimated;data=null;manual=false;selectedDay=0;selectedId=null;
    closeSearch();rebuildDays();loadWeather(); announce("已切换到"+p.name);
  }
  function locate() {
    if(!navigator.geolocation||!window.isSecureContext){searchNotice="当前位置需要 HTTPS 和定位支持，可直接搜索地点。";listResults();return;}
    clearTimeout(timer);searchTask?.abort();
    const attempt=++geoRequest;
    geoPending=true;searchNotice="正在定位…";listResults();
    navigator.geolocation.getCurrentPosition(pos=>{
      if(!visible||!searchOpen||attempt!==geoRequest)return;
      const lat=Math.round(pos.coords.latitude*1000)/1000,lon=Math.round(pos.coords.longitude*1000)/1000;
      const nearby=cities.find(p=>Math.abs(p.lat-lat)<.3&&Math.abs(p.lon-lon)<.3);
      const tz=nearby?.timezone||Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC";
      setPlace({name:nearby?nearby.name+"附近":"当前位置",lat,lon,timezone:tz},!nearby);
    },error=>{if(!visible||!searchOpen||attempt!==geoRequest)return;geoPending=false;searchNotice=error.code===1?"定位未获授权，可搜索城市继续。":"暂时无法定位，可搜索城市继续。";listResults();},{enableHighAccuracy:false,timeout:10000,maximumAge:300000});
  }
  async function click(event) {
    const button=event.target.closest("button");
    if(!button){if(event.target===overlay)closeSearch();return;}
    if(button.dataset.scope){adviceScope=button.dataset.scope;refresh();return;}
    if(button.dataset.day!=null){
      adviceScope="window";
      manual=true;selectedDay=Number(button.dataset.day);const dateWindows=days[selectedDay].windows;
      selectedId=chooseWindow([days[selectedDay]],data,place.timezone,Date.now(),reference?.preferredWindow)?.window.id??dateWindows[0]?.id;refresh();
    } else if(button.dataset.window){adviceScope="window";manual=true;selectedId=button.dataset.window;refresh();}
    else if(button.dataset.place!=null&&searchList[+button.dataset.place])setPlace(searchList[+button.dataset.place]);
    else switch(button.dataset.act) {
      case "search": openSearch();break;
      case "close": closeSearch();break;
      case "locate": locate();break;
      case "retry": loadWeather();break;
      case "reference": onShowRef?.();break;
      case "shoot": if(adviceScope==="now"&&currentCue)onShoot?.(currentCue);break;
      case "save": {
        const d=days[selectedDay],w=d.windows.find(o=>o.id===selectedId)||d.windows[0];
        if(!w||busy||w.to<=Date.now()||selectedSaved.has(savedKey(w)))break;
        const id=savedKey(w);
        const h=hourAt(data,(w.from+w.to)/2,place.timezone);
        const range=clock(w.from,place.timezone)+"–"+clock(w.to,place.timezone);
        const setup=shootingSetup(solar((w.from+w.to)/2,place).height,h);
        const notes=[windowAdvice(w,setup),h?condition(h)+"。":"根据当地天文时刻推算，天气待现场确认。","1× 主摄。"+setup.exposure,setup.steady].join(" ");
        busy=true;refresh();
        try{
          if(typeof onSavePlan!=="function")throw new Error();
          await onSavePlan({windowId:w.id,title:w.title,location:place.name,date:d.date,time:d.date+" "+range,timezone:place.timezone,place:{...place},notes,settings:{lens:setup.lens,exposure:setup.exposure,steady:setup.steady,manual:setup.manual},startAt:new Date(w.from).toISOString(),endAt:new Date(w.to).toISOString()});
          selectedSaved.add(id); if(visible)announce("已保存，可在作品的拍摄计划中查看。");
        }catch{if(visible)announce("保存失败，请重试。");}
        finally{busy=false;refresh();}
        break;
      }
    }
  }
  function input(event) {
    if(!event.target.matches(".fp-form input"))return;
    searchText=event.target.value;clearTimeout(timer);searchTask?.abort();geoRequest++;geoPending=false;
    const term=searchText.trim().toLowerCase();
    searchList=term?cities.filter(p=>(p.name+" "+p.alias+" "+p.region).toLowerCase().includes(term)):cities.slice(0,6);
    searchNotice=term?"正在搜索…":"常用地点";listResults();
    const q=searchText;timer=setTimeout(()=>search(q),240);
  }
  function submit(event) {if(event.target.matches(".fp-form")){event.preventDefault();clearTimeout(timer);geoRequest++;geoPending=false;search(searchText);}}
  function keyboard(event) {
    if(!searchOpen)return;
    if(event.key==="Escape"){event.preventDefault();closeSearch();}
    if(event.key==="Tab"){
      const items=[...overlay.querySelectorAll("input,button:not(:disabled)")];
      if(event.shiftKey&&document.activeElement===items[0]){event.preventDefault();items.at(-1).focus();}
      if(!event.shiftKey&&document.activeElement===items.at(-1)){event.preventDefault();items[0]?.focus();}
    }
  }
  shell.addEventListener("click",click);shell.addEventListener("input",input);shell.addEventListener("submit",submit);shell.addEventListener("keydown",keyboard);
  function updateClock(retry=false) {
    if(!visible||document.visibilityState==="hidden")return;
    const now=Date.now(),rolled=days[0].date!==local(now,place.timezone).slice(0,10);
    if(rolled)rebuildDays(true);
    if(rolled||(retry&&status!=="loading")||now-lastAttempt>=30*minute){loadWeather();return;}
    if(!manual)chooseDefault();
    refresh();
  }
  const resume=()=>updateClock(), reconnect=()=>updateClock(true);
  const tick=setInterval(resume,minute);
  document.addEventListener("visibilitychange",resume);
  window.addEventListener("pageshow",resume);
  window.addEventListener("online",reconnect);
  const draw=()=>{if(!visible)return;const d=days[selectedDay],w=d.windows.find(x=>x.id===selectedId)||d.windows[0];plot(content.querySelector("canvas"),d,w,place.timezone);};
  const onToggle=event=>{if(event.target.dataset?.panel==="solar"&&event.target.open)draw();};
  shell.addEventListener("toggle",onToggle,true);
  if(typeof ResizeObserver!=="undefined"){resize=new ResizeObserver(draw);resize.observe(content);}
  rebuildDays();loadWeather();
  return ()=>{visible=false;clearInterval(tick);document.removeEventListener("visibilitychange",resume);
    window.removeEventListener("pageshow",resume);window.removeEventListener("online",reconnect);clearTimeout(timer);weatherTask?.abort();searchTask?.abort();resize?.disconnect();shell.removeEventListener("toggle",onToggle,true);shell.removeEventListener("click",click);shell.removeEventListener("input",input);shell.removeEventListener("submit",submit);shell.removeEventListener("keydown",keyboard);};
}
