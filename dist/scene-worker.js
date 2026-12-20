import {readModel,embed} from './scene-model.js';

let model;
self.onmessage=({data})=>{
  try{
    if(data.bytes)model=readModel(new Uint8Array(data.bytes));
    self.postMessage({vector:embed(model,data.pixels)});
  }catch{
    self.postMessage({error:'场景识别暂时不可用'});
  }
};
