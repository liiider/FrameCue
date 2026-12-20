// Prepare a private, local contact sheet. Nothing here can mark a photo approved.
import {readFile,writeFile,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {credits} from '../dist/gallery-codec.js';
import {escapeText as esc} from '../dist/ui.js';
import {readModel} from '../dist/scene-model.js';
import {examine,hash} from './gallery-photo.mjs';
import {checkDistinct,readGallery,reservedPhotos,technicalGate} from './catalog-publish.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
export function submission(raw){
 if(typeof raw?.id!=='string'||!/^wc-[1-9]\d{0,12}$/.test(raw.id))throw Error('无效的照片编号');
 return {id:raw.id,...credits(raw)};
}

export function draftPhoto(raw,features,denied,archive){
 const item=submission(raw);
 const {width,height,hash}=features;
 if([item.id,item.source,hash].some(key=>denied.has(key)))throw Error('已入库、重复提交或已保留作验收样本');
 technicalGate(item.id,features);
 checkDistinct([{id:item.id,...features}],archive);
 return {id:item.id,review:'pending',hash,width,height,topic:'',subject:'',category:'',guide:'',weight:60,
   title:'',clue:'',alt:'',cue:'',settings:{lens:'',exposure:'',approach:''},...item};
}

const localFile=item=>'jpeg/'+item.id.slice(3)+'.jpg';
export function reviewPage(rows){
 const cards=rows.map(({input,quality:q,reason},i)=>{
   const label=reason?'拦截 · '+reason:'待审';
   const item=input&&submission(input);
   return '<article><strong>'+String(i+1)+' · '+esc(label)+'</strong>'+
     (item?'<a href="'+localFile(item)+'"><img loading="lazy" alt="'+esc(item.originalTitle)+'" src="'+localFile(item)+'"></a>'+
       '<p>'+esc(item.id)+' · '+esc(item.author)+' · <a href="'+esc(item.licenseUrl)+'">'+esc(item.license)+'</a></p>'+
       '<a href="'+esc(item.source)+'">'+esc(item.originalTitle)+'</a>':'')+
     (q?'<p>对比度 '+esc(q.contrast)+' · 细节 '+esc(q.detail)+' · 过亮 '+Math.round(q.bright*100)+'% · 过暗 '+Math.round(q.dark*100)+'%</p>':'')+'</article>';
 }).join('');
 return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
   '<meta name="referrer" content="no-referrer"><title>FrameCue 选片</title>'+
   '<style>body{background:#f5f4ee;color:#192d26;font:16px/1.6 system-ui;margin:4vw}a{color:#256153}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:2em}article{overflow-wrap:anywhere}img{display:block;width:100%;height:18em;object-fit:contain;background:#19211e;margin:1em 0}p{font-size:.9em}</style>'+
   '<h1>参考图初筛</h1><p>核对原作、许可与署名。放大检查主体、清晰度、水印和人物隐私。选出能在现场复现、有明确构图方法的照片，再填写题材、取景和曝光建议。</p>'+
   '<main>'+cards+'</main></html>';
}

async function prepare(input){
 const bytes=await readFile(join(root,'dist/model/mobile.bin'));
 const {photos,model}=JSON.parse(await readFile(join(root,'dist/scene-index.json')));
 if(model!==hash(bytes))throw Error('Rebuild the starter index first');
 const net=readModel(bytes);
 const {rows}=await readGallery(join(root,'dist/catalog'),model);
 const archive=[...Object.entries(photos).map(([id,r])=>({id,...r})),...rows];
 const denied=await reservedPhotos(photos);
 const mark=r=>{for(const key of [r.id,r.source,r.hash])denied.add(key);};
 for(const ref of rows)mark(ref);
 const lines=(await readFile(join(input,'photos.jsonl'),'utf8')).trim().split(/\r?\n/).filter(Boolean);
 if(!lines.length||lines.length>500)throw Error('每批请选择 1 至 500 张照片');
 const report=[],pending=[];
 for(const line of lines){
   const result={};
   try{
     const item=submission(JSON.parse(line));
     result.input=item;
     const file=join(input,localFile(item));
     if((await stat(file)).size>1600000)throw Error('照片超过大小限制');
     const {features}=examine(net,await readFile(file));
     result.quality=features.quality;
     const draft=draftPhoto(item,features,denied,archive);
     pending.push(draft);mark(draft);
     archive.push({id:item.id,...features});
   }catch(error){result.reason=error.code||error.message;}
   report.push(result);
 }
 const name='review-'+Date.now();
 await writeFile(join(input,name+'.html'),reviewPage(report),{flag:'wx'});
 await writeFile(join(input,name+'.jsonl'),pending.map(x=>JSON.stringify(x)+'\n').join(''),{flag:'wx'});
 console.log(name,report.length,'candidates,',pending.length,'pending review,',report.length-pending.length,'rejected.');
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 await prepare(resolve(root,process.argv[2]||'gallery/incoming'));
}
