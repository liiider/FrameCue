// Each cell records relative luminance and edge density. Both signatures ignore
// absolute exposure so a change in the weather does not dominate the layout.
export function layoutSignature(rgba,width,height) {
  const cells=16;
  const light=new Float64Array(cells),edges=new Float64Array(cells),counts=new Uint32Array(cells);
  const gray=new Float64Array(width*height);
  for(let i=0;i<gray.length;i++)gray[i]=.2126*rgba[4*i]+.7152*rgba[4*i+1]+.0722*rgba[4*i+2];
  for(let y=1;y<height-1;y++)for(let x=1;x<width-1;x++){
    const cell=Math.floor(4*y/height)*4+Math.floor(4*x/width),i=y*width+x;
    counts[cell]++;
    light[cell]+=gray[i];
    edges[cell]+=Math.abs(gray[i+1]-gray[i-1])+Math.abs(gray[i+width]-gray[i-width]);
  }
  const normalize=values=>{
    const means=Array.from(values,(v,i)=>v/Math.max(1,counts[i]));
    const mean=means.reduce((a,b)=>a+b,0)/cells;
    const scale=Math.max(12,Math.sqrt(means.reduce((a,v)=>a+(v-mean)**2,0)/cells));
    return means.map(v=>(v-mean)/scale);
  };
  const tones=Array(15).fill(0);
  for(let i=0;i<rgba.length;i+=4){
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2],hi=Math.max(r,g,b),d=hi-Math.min(r,g,b);
    if(d<22||hi<36)tones[12+Math.floor(hi/86)]++;
    else {
      const hue=hi===r?(g-b)/d:hi===g?2+(b-r)/d:4+(r-g)/d;
      tones[Math.round((hue+6)*2)%12]++;
    }
  }
  return {light:normalize(light),edges:normalize(edges),tones:tones.map(n=>n/(width*height))};
}
export function layoutDistance(a,b) {
  const difference=(x,y)=>x.reduce((sum,v,i)=>sum+Math.abs(v-y[i]),0)/x.length;
  return .45*difference(a.light,b.light)+.55*difference(a.edges,b.edges);
}
export function cosine(a,b,count=a?.length){
  if(!a?.length||a.length!==b?.length)return 0;
  let dot=0,left=0,right=0;
  for(let i=0;i<count;i++){
    dot+=a[i]*b[i];left+=a[i]*a[i];right+=b[i]*b[i];
  }
  return dot/Math.sqrt(left*right)||0;
}

// Suppress features shared by almost every outdoor scene. Keep the centre
// fixed to the built-in set so personal imports cannot shift the calibration.
export function galleryMean(entries){
  const mean=new Float32Array(entries[0].vector.length);
  for(const {vector} of entries){
    const norm=Math.hypot(...vector)||1;
    for(let i=0;i<mean.length;i++)mean[i]+=vector[i]/norm/entries.length;
  }
  return mean;
}

function centered(vector,mean){
  const norm=Math.hypot(...vector)||1;
  return Array.from(vector,(v,i)=>v/norm-mean[i]);
}

function scoreReference(query,ref,mean,signature){
  const scene=cosine(query.vector,ref.vector);
  // The first half describes the whole scene. The other half represents
  // local patches, which can match a texture on quite different subjects.
  const subject=cosine(query.vector,ref.vector,Math.min(384,query.vector.length));
  const distinctive=mean?cosine(signature,centered(ref.vector,mean)):scene;
  return composition(query,ref,scene,subject,distinctive);
}

function composition(query,ref,scene,subject,distinctive){
  const structure=Math.max(0,1-layoutDistance(query.layout,ref.layout)/1.5);
  const colour=ref.layout.tones.reduce((sum,t,i)=>sum+Math.min(t,query.layout.tones[i]),0);
  const shape=Math.exp(-Math.abs(Math.log(query.ratio/ref.ratio)));
  const score=.34*scene+.46*distinctive+.09*structure+.08*colour+.03*shape;
  return {ref,score,scene,subject,distinctive,structure,colour};
}

// Require support in both the original and mean-centred feature spaces.
// Geometry alone frequently confuses a round subject with a spiral staircase.
export function rankReferences(query,entries,mean){
  const signature=mean?centered(query.vector,mean):null;
  const ranked=entries.map(ref=>scoreReference(query,ref,mean,signature))
    .filter(hit=>hit.scene>=.23&&hit.subject>=.16&&hit.distinctive>=.18&&hit.score>=.27)
    .sort((a,b)=>b.score-a.score);
  return selectMatches(ranked);
}

function selectMatches(ranked,diverse=false,large=false){
  if(diverse){
    // Larger pools contain many accidental matches for a similar background.
    // Require evidence about the subject before asking for a single photo.
    const best=large?corroborated(ranked):ranked.find(credible);
    return best?alternatives(best,ranked):[];
  }
  const best=ranked.find(hit=>hit.scene>=.26&&hit.subject>=.18&&hit.distinctive>=.20&&hit.score>=.35);
  if(!best)return [];
  const top=[];
  for(const hit of [best,...ranked]){
    if(hit.score<best.score-.18)break;
    if(top.some(h=>h.ref.id===hit.ref.id||cosine(h.ref.vector,hit.ref.vector)>.94&&layoutDistance(h.ref.layout,hit.ref.layout)<.18))continue;
    top.push(hit);
    if(top.length===3)break;
  }
  return top;
}

const credible=hit=>hit.scene>=.31&&hit.subject>=.23&&hit.distinctive>=.24&&hit.score>=.40;
const priority=hit=>hit.score+.0002*(hit.ref.weight??80);

// A single weak neighbour becomes common as the collection grows. Close,
// separately reviewed examples of the same subject can support one another.
// Count only the nearest alternatives and cap the bonus at five points.
function corroborated(ranked){
  const pool=ranked.filter(h=>h.subject>=.22&&h.scene>=.30&&h.distinctive>=.23).slice(0,24);
  let best,high=-Infinity;
  for(const hit of pool){
    if(!credible(hit))continue;
    const strength=(hit.subject+hit.score)/2;
    if(strength<.405)continue;
    let support=0,count=0;
    for(const neighbour of pool){
      if(neighbour===hit)continue;
      if(count++===7)break;
      if(hit.ref.subject&&hit.ref.subject===neighbour.ref.subject){
        support+=Math.max(0,1-10*(pool[0].score-neighbour.score));
      }
    }
    if(strength<.48&&support<1.35)continue;
    const adjusted=priority(hit)+Math.min(.05,.02*support);
    if(adjusted>high){best=hit;high=adjusted;}
  }
  return best;
}

// Diversity may break a close tie, but never rescue a weak visual match.
function alternatives(best,ranked){
  const top=[best];
  const pool=ranked.filter(h=>h!==best&&h.score>=Math.max(.38,best.score-.14)
    &&h.scene>=Math.max(.30,best.scene-.14)&&h.subject>=Math.max(.22,best.subject-.16)&&h.distinctive>=.23).slice(0,32);
  while(top.length<3){
    let next,high=-Infinity;
    for(const hit of pool){
      if(top.some(x=>x.ref.id===hit.ref.id))continue;
      const affinity=Math.max(...top.map(x=>cosine(x.ref.vector,hit.ref.vector)));
      const repeat=top.some(x=>x.ref.subject&&x.ref.subject===hit.ref.subject&&x.ref.guide===hit.ref.guide);
      if(affinity>.9||repeat&&affinity>.77)continue;
      const distinct=top.every(x=>x.ref.guide!==hit.ref.guide);
      const sameSubject=best.ref.subject&&best.ref.subject===hit.ref.subject;
      const score=hit.score+(sameSubject?.026:0)+(distinct?.02:0)-(repeat?.032:0)-.13*Math.max(0,affinity-.58);
      if(score>high){high=score;next=hit;}
    }
    if(!next)break;
    top.push(next);
  }
  return top;
}

function factors(vector,mean,squared){
  let norm=0,subject=0,dot=0;
  for(let i=0;i<vector.length;i++){
    const x=vector[i];
    norm+=x*x;dot+=x*mean[i];
    if(i<384)subject+=x*x;
  }
  norm=Math.sqrt(norm)||1;
  const projection=dot/norm;
  const centered=Math.sqrt(Math.max(0,1-2*projection+squared))||1;
  return {norm,subject:Math.sqrt(subject)||1,projection,centered};
}

// Expand the centred dot product once instead of allocating a 768-element
// array per image per query. The original scorer above remains a test oracle.
export function makeRanking(entries,mean){
  const squared=mean.reduce((a,x)=>a+x*x,0);
  const rows=entries.map(ref=>({ref,...factors(ref.vector,mean,squared)}));
  return {mean,squared,rows};
}

export function rankPrepared(query,prepared,{include=null,personal=[],diverse=false}={}){
  const {mean,squared,rows}=prepared;
  const q=factors(query.vector,mean,squared),ranked=[];
  const n=Math.min(384,mean.length);
  let extended=0;
  function compare(row){
    const {ref}=row;
    if(include&&!include(ref))return;
    if(ref.remote)extended++;
    const v=ref.vector;
    let dot=0;
    for(let i=0;i<n;i++)dot+=query.vector[i]*v[i];
    const subject=dot/(q.subject*row.subject);
    if(subject<.16)return;
    for(let i=n;i<mean.length;i++)dot+=query.vector[i]*v[i];
    const scene=dot/(q.norm*row.norm);
    if(scene<.23)return;
    const distinctive=(scene-q.projection-row.projection+squared)/(q.centered*row.centered);
    if(distinctive<.18)return;
    const hit=composition(query,ref,scene,subject,distinctive);
    if(hit.score>=.27)ranked.push(hit);
  }
  for(const row of rows)compare(row);
  for(const ref of personal)compare({ref,...factors(ref.vector,mean,squared)});
  if(extended&&diverse){
    for(const hit of ranked){
      // Keep geometry and colour at 20%. Promote whole-scene semantics over
      // textures, and use editorial priority only to settle very close scores.
      hit.score+=.15*hit.subject+.06*hit.scene-.21*hit.distinctive;
    }
    return selectMatches(ranked.sort((a,b)=>priority(b)-priority(a)),true,extended>=256);
  }
  return selectMatches(ranked.sort((a,b)=>b.score-a.score));
}
