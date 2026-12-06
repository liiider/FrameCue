import test from 'node:test';
import assert from 'node:assert/strict';
import {boundary, sunDay, hourAt, chooseWindow, usableForecast, shootingSetup, mountPlanner} from '../dist/planner.js';
import {handleWeather} from '../server/weather.mjs';

const instant=Date.parse('2026-12-05T16:10:00Z');
const chengdu={name:'成都',lat:30.657,lon:104.066,timezone:'Asia/Shanghai'};
const newYork={name:'纽约',lat:40.713,lon:-74.006,timezone:'America/New_York'};
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('day boundaries follow the destination timezone, including DST and fractional offsets',()=>{
  assert.equal(new Date(boundary('2026-12-06','Pacific/Kiritimati')).toISOString(),'2026-12-05T10:00:00.000Z');
  assert.equal(new Date(boundary('2026-12-06','Asia/Kathmandu')).toISOString(),'2026-12-05T18:15:00.000Z');
  for(const [date,hours] of [['2026-03-08',23],['2026-11-01',25]]){
    const d=sunDay(date,newYork);
    assert.equal((d.to-d.from)/3600000,hours);
    assert.deepEqual(d.windows.map(w=>w.id),['dawn','sunrise','sunset','dusk']);
    assert.ok(d.windows.every(w=>w.from>=d.from&&w.from<w.to&&w.to<=d.to));
  }
  assert.equal(sunDay('2026-12-21',{...newYork,lat:89,lon:0,timezone:'UTC'}).windows.length,0);
});

test('weather matches absolute time in both repeated hours and reads older local-time caches',()=>{
  const time=[Date.parse('2026-11-01T05:00:00Z')/1000,Date.parse('2026-11-01T06:00:00Z')/1000];
  const weather={hourly:{time,temperature_2m:[10,7]}};
  assert.equal(hourAt(weather,(time[0]+1800)*1000,newYork.timezone).temp,10);
  assert.equal(hourAt(weather,(time[1]+1800)*1000,newYork.timezone).temp,7);
  assert.equal(hourAt(weather,(time[1]+3600)*1000,newYork.timezone),null);
  assert.equal(hourAt({hourly:{time,cloud_cover:[null,null]}},(time[0]+1)*1000,'UTC'),null);
  const cached={hourly:{time:['2026-12-06T00:00'],cloud_cover:[20]}};
  assert.equal(hourAt(cached,instant,chengdu.timezone).cloud,20);
});

test('window ranking excludes elapsed windows and handles missing forecast data',()=>{
  const w=(from,to)=>({from,to,tone:'gold'});
  const first=w(instant-3600000,instant), current=w(instant-100,instant+100), later=w(instant+3600000,instant+3650000);
  const days=[{windows:[first,current,later]}];
  assert.equal(chooseWindow(days,null,'UTC',instant).window,current);
  assert.equal(chooseWindow(days,null,'UTC',later.to),undefined);
  const partial={hourly:{time:[(instant-200)/1000],cloud_cover:[100],precipitation_probability:[100],wind_speed_10m:[90]}};
  assert.equal(chooseWindow(days,partial,'UTC',instant).window,current);
});

test('a sunset reference selects the next available sunset and falls back when none is left',()=>{
  const windows=sunDay('2026-12-06',chengdu).windows;
  const day={windows};
  assert.equal(chooseWindow([day],null,chengdu.timezone,instant,'sunset').window.id,'sunset');
  const afterSunset=windows.find(w=>w.id==='sunset').to;
  assert.equal(chooseWindow([day],null,chengdu.timezone,afterSunset,'sunset').window.id,'dusk');
});

test('weather cache expires after a day, and rejects future or malformed records',()=>{
  const data={timezone:'UTC',hourly:{time:[instant/1000]},fetchedAt:instant-3600000};
  assert.equal(usableForecast(data,instant),true);
  assert.equal(usableForecast({...data,fetchedAt:instant-86400000},instant),false);
  assert.equal(usableForecast({...data,fetchedAt:instant+86400000},instant),false);
  assert.equal(usableForecast({...data,hourly:{time:'bad'}},instant),false);
});

function surface(){
  const listeners=new Map(),nodes=new Map();
  return {
    innerHTML:'',textContent:'',hidden:false,disabled:false,focus(){},
    addEventListener(key,cb){listeners.set(key,cb)},
    removeEventListener(key){listeners.delete(key)},
    fire(key,event={}){return listeners.get(key)?.(event)},
    querySelector(key){
      if(key==='canvas')return null;
      if(!nodes.has(key))nodes.set(key,surface());
      return nodes.get(key);
    }
  };
}

function browser(t,options={}){
  const before=new Map();
  const install=(key,value)=>{
    before.set(key,Object.getOwnPropertyDescriptor(globalThis,key));
    Object.defineProperty(globalThis,key,{value,writable:true,configurable:true});
  };
  let now=instant;
  t.mock.method(Date,'now',()=>now);
  const w=surface(),doc=surface(),root=surface(),storage=new Map(),locations=[];
  w.isSecureContext=true;doc.visibilityState='visible';
  install('window',w);install('document',doc);
  install('navigator',{geolocation:{getCurrentPosition(ok,fail){locations.push({ok,fail})}}});
  install('localStorage',{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value)});
  install('fetch',options.fetch|| (async()=>{throw new Error('offline')}));
  if(options.cache)storage.set('framecue-weather:30.657,104.066',JSON.stringify(options.cache));
  const dispose=mountPlanner(root,options);
  t.after(()=>{
    dispose();
    for(const [key,descriptor] of before)if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key];
  });
  const shell=root.querySelector('.fc-plan');
  const click=dataset=>shell.fire('click',{target:{closest:()=>({dataset})}});
  const input=value=>shell.fire('input',{target:{value,matches:()=>true}});
  return {click,input,locations,doc,shell,w,storage,setNow:value=>{now=value},content:shell.querySelector('.fp-content'),
    overlay:shell.querySelector('.fp-overlay'),live:shell.querySelector('.fp-live')};
}

test('a discarded location request cannot take over a reopened sheet or a new search',async t=>{
  const selections=[];
  const b=browser(t,{onPlace:p=>selections.push(p)});
  await flush();
  await b.click({act:'search'});await b.click({act:'locate'});await b.click({act:'close'});await b.click({act:'search'});
  b.locations[0].ok({coords:{latitude:48.85,longitude:2.35}});
  assert.equal(selections.length,0);
  await b.click({act:'locate'});b.input('北京');
  b.locations[1].ok({coords:{latitude:35.68,longitude:139.76}});
  assert.equal(selections.length,0);
  assert.match(b.overlay.querySelector('.fp-search-results').innerHTML,/北京/);
  assert.doesNotMatch(b.overlay.querySelector('.fp-search-results').innerHTML,/成都/);
});

test('late weather responses cannot replace the chosen city or its timezone',async t=>{
  const pending=[],places=[];
  const b=browser(t,{fetch:url=>new Promise(resolve=>pending.push({url,resolve})),onPlace:p=>places.push(p)});
  await b.click({act:'search'});await b.click({place:'3'});
  assert.equal(places.at(-1).name,'东京');
  const forecast=(timezone,temp)=>Response.json({timezone,fetchedAt:instant,current:{temperature_2m:temp,weather_code:0},
    hourly:{time:[instant/1000],temperature_2m:[temp]}});
  pending[1].resolve(forecast('Asia/Tokyo',12));await flush();
  pending[0].resolve(forecast('Asia/Shanghai',30));await flush();await b.click({scope:'now'});
  assert.match(b.content.innerHTML,/12°C/);assert.doesNotMatch(b.content.innerHTML,/30°C/);
  assert.equal(b.shell.querySelector('.fp-place span').textContent,'东京');
});

test('returning after local midnight advances the five-day range',async t=>{
  const b=browser(t);await flush();
  assert.match(b.content.innerHTML,/12\/06/);assert.match(b.content.innerHTML,/12\/10/);
  b.setNow(Date.parse('2026-12-06T16:05:00Z'));b.doc.fire('visibilitychange');await flush();
  assert.doesNotMatch(b.content.innerHTML,/12\/06/);assert.match(b.content.innerHTML,/12\/11/);
  assert.match(b.content.innerHTML,/逐时预报暂不可用/);
});

test('offline cached weather displays the current forecast hour and identifies its source',async t=>{
  const b=browser(t,{cache:{timezone:'Asia/Shanghai',fetchedAt:instant-7200000,current:{temperature_2m:35,weather_code:0},
    hourly:{time:['2026-12-06T00:00'],temperature_2m:[12],weather_code:[3]}}});await flush();
  await b.click({scope:'now'});assert.match(b.content.innerHTML,/缓存预报 · 阴天 · 12°C/);assert.doesNotMatch(b.content.innerHTML,/35°C/);
});

test('save failure permits retry; a successful plan preserves the exact destination window',async t=>{
  const saved=[];let failed=false;
  const b=browser(t,{onSavePlan:async p=>{if(!failed){failed=true;throw Error('full')}saved.push(p)}});
  await flush();await b.click({day:'1'});await b.click({window:'sunset'});
  await b.click({act:'save'});assert.match(b.live.textContent,/保存失败/);
  await b.click({act:'save'});await b.click({act:'save'});assert.equal(saved.length,1);
  const p=saved[0],d=sunDay('2026-12-07',chengdu),w=d.windows.find(x=>x.id==='sunset');
  assert.equal(p.location,'成都');assert.equal(p.timezone,'Asia/Shanghai');assert.equal(p.date,d.date);
  assert.equal(p.startAt,new Date(w.from).toISOString());assert.equal(p.endAt,new Date(w.to).toISOString());
  assert.match(p.notes,/根据当地天文时刻推算/);assert.match(b.live.textContent,/作品的拍摄计划/);
});

test('saved plans are marked after a remount; expired windows cannot create a new plan',async t=>{
  const calls=[];const b=browser(t,{hasSavedPlan:async()=>true,onSavePlan:p=>calls.push(p)});
  await flush();assert.match(b.content.innerHTML,/已保存计划/);
  await b.click({act:'save'});assert.deepEqual(calls,[]);
  b.setNow(Date.parse('2026-12-06T08:00:00Z'));await b.click({day:'0'});await b.click({window:'sunrise'});
  await b.click({act:'save'});assert.deepEqual(calls,[]);
});

test('weather proxy requests absolute timestamps on demand and preserves the earlier API default',async t=>{
  const urls=[];t.mock.method(globalThis,'fetch',async url=>{
    urls.push(new URL(url));return Response.json({timezone:'Asia/Shanghai',hourly:{time:[instant/1000]}});
  });
  for(const flag of ['&timeformat=unixtime','']){
    const res=await handleWeather(new Request('https://framecue.test/api/weather?lat=30.657&lon=104.066'+flag));
    assert.equal(res.status,200);
  }
  assert.equal(urls[0].searchParams.get('timeformat'),'unixtime');assert.equal(urls[1].searchParams.get('timeformat'),null);
  assert.equal((await handleWeather(new Request('https://framecue.test/api/weather?lat=120&lon=1'))).status,400);
});


test('a manual retry restores fresh weather after an outage',async t=>{
  let attempts=0;
  const b=browser(t,{fetch:async()=>{
    if(++attempts===1)throw Error('network unavailable');
    return Response.json({timezone:'Asia/Shanghai',fetchedAt:instant,current:{temperature_2m:16,weather_code:0},
      hourly:{time:[instant/1000],temperature_2m:[16]}});
  }});
  await flush();assert.match(b.content.innerHTML,/重试天气/);
  await b.click({act:'retry'});await flush();
  await b.click({scope:'now'});assert.match(b.content.innerHTML,/晴 · 16°C/);assert.doesNotMatch(b.content.innerHTML,/重试天气/);
});

test('a resolved GPS timezone is persisted and replaces the device-timezone estimate',async t=>{
  const places=[];
  const b=browser(t,{onPlace:p=>places.push(p),fetch:async url=>{
    if(!url.includes('lat=27.700'))throw Error('offline');
    return Response.json({timezone:'Asia/Kathmandu',fetchedAt:instant,hourly:{time:[instant/1000],temperature_2m:[9]}});
  }});
  await flush();await b.click({act:'search'});await b.click({act:'locate'});
  b.locations[0].ok({coords:{latitude:27.7,longitude:85.33}});await flush();
  assert.equal(places[0].timezoneEstimated,true);assert.equal(places.at(-1).timezone,'Asia/Kathmandu');
  assert.equal(places.at(-1).timezoneEstimated,false);assert.doesNotMatch(b.content.innerHTML,/采用设备时区/);
});



test('camera starting points adapt to sun height, low clouds, wet surfaces, and wind',()=>{
  const morning=shootingSetup(4,{cloud:7,code:0});
  assert.equal(morning.phase,'低角度阳光');assert.match(morning.exposure,/亮部.*0\.3 EV/);
  const overcast=shootingSetup(3,{cloud:90,code:3});
  assert.equal(overcast.obscured,true);assert.match(overcast.scene,/柔光/);
  const dark=shootingSetup(-15,{cloud:90,code:3});
  assert.equal(dark.phase,'夜间');assert.match(dark.scene,/路灯/);assert.doesNotMatch(dark.scene,/直射光/);
  assert.match(dark.steady,/静物靠稳/);assert.match(dark.manual,/1\/4 秒/);
  assert.equal(shootingSetup(-3,null).phase,'暮光');assert.match(shootingSetup(-3,null).scene,/云量待现场确认/);
  assert.match(shootingSetup(30,{rain:75}).scene,/概率较高/);
  assert.match(shootingSetup(15,{code:61}).exposure,/反光/);
  assert.match(shootingSetup(9,{code:71}).exposure,/雪面/);
  assert.match(shootingSetup(8,{cloud:12,wind:30}).steady,/阵风/);
});

test('current advice follows the actual time, while saving retains the selected future window',async t=>{
  const saved=[];
  let cue; const b=browser(t,{onSavePlan:async p=>saved.push(p),onShoot:value=>{cue=value}});await flush();
  await b.click({day:'1'});await b.click({window:'sunset'});
  assert.match(b.content.innerHTML,/明天 · 12\/07[\s\S]*?<h2>日落金光<\/h2>/);
  await b.click({scope:'now'});
  assert.match(b.content.innerHTML,/00:10 当地时间[\s\S]*?<h2>夜间<\/h2>/);
  await b.click({act:'shoot'});assert.equal(cue.title,'成都 · 夜间');assert.match(cue.hint,/稳定光源/);
  assert.match(b.content.innerHTML,/仅按太阳位置估算/);
  assert.match(b.content.innerHTML,/手动相机的快门起点/);
  assert.doesNotMatch(b.content.innerHTML,/data-act="save"/);
  await b.click({scope:'window'});assert.match(b.content.innerHTML,/明天 · 12\/07[\s\S]*?<h2>日落金光<\/h2>/);
  await b.click({act:'save'});assert.equal(saved[0].windowId,'sunset');
  assert.equal(saved[0].date,'2026-12-07');assert.doesNotMatch(saved[0].settings.manual,/1\/4 秒/);
  assert.match(saved[0].notes,/1× 主摄/);
});

test('official Open-Meteo Berlin example is readable as a legacy local-hour forecast',()=>{
  // Values from the provider's published JSON Return Object, not a live or deployed forecast.
  const sample={timezone:'Europe/Berlin',hourly:{time:['2022-07-01T00:00','2022-07-01T01:00'],temperature_2m:[13,12.7]}};
  assert.equal(hourAt(sample,Date.parse('2022-06-30T22:30:00Z'),sample.timezone).temp,13);
  assert.equal(hourAt(sample,Date.parse('2022-06-30T23:30:00Z'),sample.timezone).temp,12.7);
});


test('the first place is an explicitly labeled example until the user chooses a destination',async t=>{
  const b=browser(t);await flush();
  const place=b.shell.querySelector('.fp-place span');
  assert.equal(place.textContent,'成都 · 示例');
  assert.match(b.content.innerHTML,/保存成都的计划/);
  await b.click({act:'search'});await b.click({place:'0'});
  assert.equal(place.textContent,'成都');
  assert.match(b.content.innerHTML,/保存拍摄计划/);
});

test('the selected window explains weather uncertainty or rain before offering to save',async t=>{
  const d=sunDay('2026-12-06',chengdu),w=d.windows.find(o=>o.id==='sunset');
  const time=Math.floor((w.from+w.to)/2/3600000)*3600;
  const cache={timezone:chengdu.timezone,fetchedAt:instant-600000,
    hourly:{time:[time],weather_code:[63],precipitation_probability:[90],cloud_cover:[95]}};
  const b=browser(t,{cache,initialPlace:chengdu});await flush();
  assert.equal(b.shell.querySelector('.fp-place span').textContent,'成都');
  assert.match(b.content.innerHTML,/预报有降水[\s\S]*?降水概率 90%[\s\S]*?data-act="save"/);
  assert.doesNotMatch(b.content.innerHTML,/五日优选/);
  await b.click({day:'1'});await b.click({window:'sunset'});
  assert.match(b.content.innerHTML,/仅按太阳位置估算[\s\S]*?data-act="save"/);
  assert.ok(b.content.innerHTML.indexOf('data-act="save"')<b.content.innerHTML.indexOf('fp-chart'));
});

test('a polar day with no twilight windows never offers a phantom plan or a current-time forecast for that day',async t=>{
  const b=browser(t,{initialPlace:{name:'北极',lat:89,lon:0,timezone:'UTC'}});await flush();
  assert.match(b.content.innerHTML,/当天没有晨昏时段/);
  assert.doesNotMatch(b.content.innerHTML,/data-act="save"|data-act="shoot"|fp-reason">找一处有稳定光源/);
});
