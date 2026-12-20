// Best-effort per-process guard on the public weather proxy. No addresses are
// written to disk. A distributed deployment should also enforce an edge quota.
export function createLimiter(max=60,period=60000,capacity=4096){
  const clients=new Map();
  return function allow(client,now=Date.now()){
    const record=clients.get(client);
    if(record&&record.until>now){
      if(record.count>=max)return false;
      record.count++;
      return true;
    }
    if(clients.size>=capacity){
      for(const [key,value] of clients){
        if(value.until<=now)clients.delete(key);
      }
      if(clients.size>=capacity)return false;
    }
    clients.set(client,{count:1,until:now+period});
    return true;
  };
}
export function limited(){
  return new Response(JSON.stringify({error:'请求过于频繁，请稍后再试'}),{
    status:429,headers:{'Content-Type':'application/json; charset=utf-8','Retry-After':'60','Cache-Control':'no-store'}
  });
}
