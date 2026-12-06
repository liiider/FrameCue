import http from 'node:http';
import https from 'node:https';
import {readFile,stat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {networkInterfaces} from 'node:os';
import {handleWeather} from './weather.mjs';
const root=fileURLToPath(new URL('../dist/',import.meta.url));
const checkDevice=process.argv.includes('--device-check')?(await import('./device-check.mjs')).deviceCheck:null;
const port=Number(process.env.FRAMECUE_PORT||(checkDevice?5174:5173)),host=process.env.FRAMECUE_HOST||'0.0.0.0';
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.jpg':'image/jpeg','.webp':'image/webp','.png':'image/png','.webmanifest':'application/manifest+json','.json':'application/json'};
async function handler(req,res) {
 try{
  const url=new URL(req.url,'http://framecue.local');
  if(checkDevice&&url.pathname==='/device-check'){await checkDevice(req,res);return;}
  if(url.pathname.startsWith('/api/')){
    if(req.method!=='GET'){res.writeHead(405,{Allow:'GET'}).end();return;}
    const result=await handleWeather(new Request(url,{method:req.method}));
    res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));return;
  }
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{Allow:'GET, HEAD'}).end();return;}
  const name=decodeURIComponent(url.pathname).replace(/^\/+/,'')||'index.html',file=path.resolve(root,name);
  if(name.split(/[\\/]/).some(part=>part.startsWith('.')||part==='server')||path.relative(root,file).startsWith('..')||path.isAbsolute(path.relative(root,file))||!Object.hasOwn(types,path.extname(file))){res.writeHead(404).end();return;}
  const info=await stat(file);if(!info.isFile())throw Error('not-file');
  const bytes=req.method==='HEAD'?null:await readFile(file);
  res.writeHead(200,{'Content-Type':types[path.extname(file)],'Content-Length':bytes?.length??info.size,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
  res.end(bytes);
 }catch(e){if(!res.headersSent)res.writeHead(e.code==='ENOENT'?404:400);res.end();}
}
const secure=process.env.FRAMECUE_TLS_KEY&&process.env.FRAMECUE_TLS_CERT;
const server=secure?https.createServer({key:await readFile(process.env.FRAMECUE_TLS_KEY),cert:await readFile(process.env.FRAMECUE_TLS_CERT)},handler):http.createServer(handler);
const verifyLAN=checkDevice&&process.argv.includes('--verify-lan');
function listening(){
 const proto=secure?'https':'http',actual=server.address().port;
 if(verifyLAN){void showVerifiedAddress(proto,actual);return;}
 console.log('FrameCue '+proto+'://localhost:'+actual);
 for(const group of Object.values(networkInterfaces()))for(const n of group)if(!n.internal&&n.family==='IPv4')console.log(proto+'://'+n.address+':'+actual+(checkDevice?'/device-check':''));
}
async function showVerifiedAddress(proto,actual){
 const {phoneAddresses,verifyPhonePage}=await import('./phone-address.mjs');
 const addresses=phoneAddresses(),failures=[];
 for(const address of addresses){
  const url=proto+'://'+address+':'+actual+'/device-check';
  try{await verifyPhonePage(url);console.log('电脑自检通过。请保持本窗口打开，在 iPhone 的 Safari 输入以下完整地址：\n'+url);return;}
  catch(e){failures.push(address+'  '+(e.code||e.message));}
 }
 console.error('电脑端自检未通过。'+(failures.length?'\n'+failures.join('\n'):'未找到启用的家庭局域网 IPv4 地址。'));
 process.exitCode=1;server.close();
}
server.once('error',e=>{
 if(verifyLAN&&e.code==='EADDRINUSE'){
  server.listen(0,host,listening);return;
 }
 console.error('FrameCue 未能监听端口 '+port+'：'+(e.code||e.message));process.exitCode=1;
});
server.listen(port,host,listening);
