import {handleWeather} from './weather.mjs';
import {createLimiter,limited} from './request-limit.mjs';
import {boundAsset} from './public-assets.mjs';

const allow=createLimiter();
export default {
  async fetch(request,env){
    const {pathname}=new URL(request.url);
    if(pathname.startsWith('/api/')){
      if(!allow(request.headers.get('CF-Connecting-IP')||'unknown'))return limited();
      return handleWeather(request);
    }
    if(request.method!=='GET'&&request.method!=='HEAD')return new Response(null,{status:405});
    return boundAsset(request,env);
  }
};
