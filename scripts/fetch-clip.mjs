// Explicit build/setup only; the runtime never downloads models or sends drawings.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {Transform, Readable} from 'node:stream';
const dir=path.resolve('assets','clip');
const name='vision_model_quantized.onnx';
const url='https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/onnx/'+name;
const expected='583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299';
const expectedBytes=89117001;
const dest=path.join(dir,name),temp=dest+'.tmp';
fs.mkdirSync(dir,{recursive:true});
async function verify(file){
  const info=await fs.promises.stat(file);if(info.size!==expectedBytes)return false;
  const h=createHash('sha256');for await(const chunk of fs.createReadStream(file))h.update(chunk);
  return h.digest('hex')===expected;
}
if(fs.existsSync(dest)&&await verify(dest)){console.log('Pinned CLIP vision model already verified.');process.exit(0);}
const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),5*60_000);
try{
  const response=await fetch(url,{signal:controller.signal});
  if(!response.ok||!response.body)throw new Error('CLIP model download failed: '+response.status);
  let bytes=0;
  const bound=new Transform({transform(chunk,_,cb){bytes+=chunk.length;cb(bytes>expectedBytes?new Error('CLIP model size exceeded expected length'):null,chunk);}});
  await pipeline(Readable.fromWeb(response.body),bound,fs.createWriteStream(temp));
  if(!await verify(temp))throw new Error('CLIP vision model SHA256/size mismatch');
  await fs.promises.rename(temp,dest);
  console.log('Pinned CLIP vision model verified.');
}finally{clearTimeout(timeout);await fs.promises.rm(temp,{force:true});}
