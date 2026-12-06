import {get as getHTTP} from 'node:http';
import {get as getHTTPS} from 'node:https';
import {networkInterfaces} from 'node:os';

export function phoneAddresses(nics=networkInterfaces()){
  return Object.entries(nics)
    .filter(([name])=>!/virtual|vmware|hyper-v|vethernet|vbox|loopback|tailscale|zerotier|wireguard|\btun\b|^meta$|蓝牙|bluetooth/i.test(name))
    .flatMap(([,addresses])=>addresses.filter(n=>n.family==='IPv4'&&!n.internal&&/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address)).map(n=>n.address));
}

export function verifyPhonePage(url){
  return new Promise((resolve,reject)=>{
    const get=url.startsWith('https:')?getHTTPS:getHTTP;
    const req=get(url,{timeout:3500},res=>{
      if(res.statusCode!==200||res.headers['x-framecue-page']!=='device-check'){
        res.resume();reject(Error('响应来自其他页面（HTTP '+res.statusCode+'）'));return;
      }
      res.setEncoding('utf8');let title='';
      res.on('data',chunk=>{if(title.length<1024)title+=chunk.slice(0,1024-title.length);});
      res.on('error',reject);
      res.on('end',()=>title.includes('<title>FrameCue 真机自检</title>')?resolve():reject(Error('自检页内容不完整')));
    });
    req.on('timeout',()=>req.destroy(Error('连接超时')));
    req.on('error',reject);
  });
}

