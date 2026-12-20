// Release URLs use only ASCII names. Reject encoded separators, dot files,
// Windows aliases and private editions before handing a request to storage.
const catalogURL=/^\/catalog\/(?:current\.json|batches\/[0-9a-f]{64}\.bin|(?:media|preview)\/[0-9a-f]{64}\.jpg)$/;
const shellURL=/^\/(?:index\.html|manifest\.webmanifest|scene-index\.json|[a-z0-9-]+\.(?:js|css)|media\/[a-z0-9-]+\.(?:jpg|png|webp)|model\/(?:mobile\.bin|LICENSE\.txt|NOTICE\.txt))$/;

export function publicPath(pathname){
  return pathname==='/'||shellURL.test(pathname)||catalogURL.test(pathname);
}
export function assetCache(pathname,ok){
  if(pathname==='/catalog/current.json')return 'no-store';
  if(ok&&catalogURL.test(pathname))return 'public, max-age=31536000, immutable';
  return 'no-cache';
}

export async function boundAsset(request,env){
  const {pathname}=new URL(request.url);
  if(!publicPath(pathname)||!env?.ASSETS)return new Response(null,{status:404});
  const asset=pathname==='/'?new Request(new URL('/index.html',request.url),request):request;
  const response=await env.ASSETS.fetch(asset);
  const headers=new Headers(response.headers);
  headers.set('Referrer-Policy','no-referrer');
  headers.set('X-Content-Type-Options','nosniff');
  headers.set('Cache-Control',assetCache(pathname,response.ok));
  return new Response(response.body,{status:response.status,headers});
}
