import wabt from 'wabt';
import {readFile,writeFile} from 'node:fs/promises';
const src=new URL('./pointwise.wat',import.meta.url);
const dist=new URL('../dist/scene-simd.js',import.meta.url);
const compiler=await wabt();
const kernel=compiler.parseWat('pointwise.wat',await readFile(src,'utf8'),{simd:true});
try{
  kernel.validate();
  const data=Buffer.from(kernel.toBinary({}).buffer).toString('base64');
  const output='// Generated from tools/pointwise.wat by npm run build:kernel.\n'+
    "export const kernel=Uint8Array.from(atob('"+data+"'),c=>c.charCodeAt(0));\n";
  if(process.argv.includes('--check')){
    if(await readFile(dist,'utf8')!==output)throw Error('Run npm run build:kernel to refresh the compiled kernel');
  }else await writeFile(dist,output);
}finally{kernel.destroy();}
