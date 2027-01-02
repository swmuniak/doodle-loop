/**
 * Optional local-only CLIP fallback. It never reads a prompt or guesses from
 * earlier chain steps; the only input is the current image. Missing or busy
 * optional model must not delay or break the normal game.
 */
import fs from 'node:fs';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import ort, { type InferenceSession } from 'onnxruntime-node';
import sharp from 'sharp';
import type {SceneRecognitionResult} from './sceneRecognition.js';
import {BORING_QUICKDRAW_CATEGORIES, formatQuickDrawLabel} from '../shared/quickdrawCatalog.js';

const ASSETS=path.resolve(process.cwd(),'assets','clip');
const SIZE=224,DIM=512,COUNT=345;
const MODEL_REPO='Xenova/clip-vit-base-patch32';
const MODEL_REV='6b7c523703ae26e39be4b03774966f8571c7f523';
const TEMPLATE='A hand-drawn doodle of {}.';
const TEXT_SHA256='61e781d9432bdaf929f39c6e00dff54a8963ea1169073097ed21181f26c65a21';
export const MODEL_SHA256='583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299';
const MEAN=[.48145466,.4578275,.40821073],STD=[.26862954,.26130258,.27577711];
interface ClipManifest { repo:string; revision:string; template:string; labels:string[]; embeddingDimension:number; logitScale:number; modelSha256:string; embeddingsSha256:string }
export interface ClipRank {label:string;prob:number}
interface Loaded { session:InferenceSession; embeddings:Float32Array; logitScale:number; labels:string[] }
let loaded:Loaded|null=null;
let loadPromise:Promise<Loaded|null>|null=null;
let busy=false,loadFailed=false;
const isEnabled=()=>process.env.DOODLE_CLIP_ENABLED==='1';

const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
async function load(labels:string[]):Promise<Loaded|null>{
  if(!isEnabled()||loadFailed)return null;
  if(loaded)return loaded;
  if(!loadPromise)loadPromise=(async()=>{
    const manifest=JSON.parse(await fs.promises.readFile(path.join(ASSETS,'manifest.json'),'utf8')) as ClipManifest;
    if(manifest.repo!==MODEL_REPO||manifest.revision!==MODEL_REV||manifest.template!==TEMPLATE||manifest.embeddingDimension!==DIM||
      labels.length!==COUNT||manifest.labels.length!==COUNT||labels.some((label,i)=>label!==manifest.labels[i])||
      !Number.isFinite(manifest.logitScale)||manifest.logitScale<=0||manifest.logitScale>200)throw new Error('CLIP label/manifest mismatch');
    const file=path.join(ASSETS,'vision_model_quantized.onnx');
    const modelSha=await new Promise<string>((ok,bad)=>{const hash=createHash('sha256');const s=fs.createReadStream(file);s.on('data',b=>hash.update(b));s.on('error',bad);s.on('end',()=>ok(hash.digest('hex')));});
    if(modelSha!==MODEL_SHA256||modelSha!==manifest.modelSha256)throw new Error('CLIP model hash mismatch');
    const packed=await fs.promises.readFile(path.join(ASSETS,'text-embeddings.f32.gz'));
    const bytes=gunzipSync(packed,{maxOutputLength:COUNT*DIM*4});
    if(bytes.length!==COUNT*DIM*4||sha(bytes)!==TEXT_SHA256||manifest.embeddingsSha256!==TEXT_SHA256)throw new Error('CLIP embedding hash or shape mismatch');
    const embeddings=new Float32Array(COUNT*DIM);
    for(let i=0;i<embeddings.length;i++){const x=bytes.readFloatLE(i*4);if(!Number.isFinite(x))throw new Error('nonfinite CLIP embedding');embeddings[i]=x;}
    // Vectors must be L2 normalized, exactly as in CLIP's forward pass.
    for(let i=0;i<COUNT;i++){let norm=0;for(let j=0;j<DIM;j++)norm+=embeddings[i*DIM+j]**2;if(Math.abs(norm-1)>.005)throw new Error('unnormalized CLIP text embedding');}
    const session=await ort.InferenceSession.create(file,{
      executionProviders:['cpu'],intraOpNumThreads:1,interOpNumThreads:1,executionMode:'sequential',graphOptimizationLevel:'all'
    });
    if(!session.inputNames.includes('pixel_values')||!session.outputNames.includes('image_embeds'))throw new Error('CLIP model signature mismatch');
    return loaded={session,embeddings,logitScale:manifest.logitScale,labels};
  })().catch(err=>{loadFailed=true;console.warn('Optional CLIP model unavailable:',err instanceof Error?err.message:String(err));return null;});
  return loadPromise;
}
export function warmupClip(labels:string[]):void{if(isEnabled())void load(labels);}
export function clipHealth(){return {clipEnabled:isEnabled(),clipReady:!!loaded,clipUnavailable:loadFailed};}

/** Reject low-quality guesses conservatively. Raw softmax across this exact
 * label set is a ranking score, not a calibrated correctness probability. */
export function chooseClipGuess(original:SceneRecognitionResult,ranked:ReadonlyArray<ClipRank>):SceneRecognitionResult {
  const a=ranked[0], b=ranked[1];
  if(!a||!b||!Number.isFinite(a.prob)||!Number.isFinite(b.prob)||a.prob<.15||a.prob-b.prob<.08||a.prob<b.prob*1.5||
     BORING_QUICKDRAW_CATEGORIES.has(a.label)||original.categories.includes(a.label)||original.isCombo)return original;
  return {text:formatQuickDrawLabel(a.label),categories:[a.label],confidence:a.prob,isCombo:false};
}
export function shouldTryClip(rgba:Uint8Array,ink:Uint8Array,w:number,h:number,prior:SceneRecognitionResult):boolean{
  // Regional multi-object evidence remains preferable to CLIP's top single class.
  if(prior.isCombo||!prior.categories.length)return false;
  let colored=0,thick=0,total=0;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x;if(ink[i]<60)continue;total++;
    const r=rgba[i*4],g=rgba[i*4+1],b=rgba[i*4+2];
    if(Math.max(r,g,b)-Math.min(r,g,b)>40)colored++;
    if(x>=2&&y>=2&&x<w-2&&y<h-2&&ink[i-2]>60&&ink[i+2]>60&&ink[i-2*w]>60&&ink[i+2*w]>60)thick++;
  }
  // Quick Draw is already a stroke classifier; prefer it on thin monochrome
  // sketches and only consult the second model on dense/filled or colored art.
  return total>=100 && (thick/total>=.22||colored/total>=.30);
}
export async function clipPixelTensor(image:Buffer) {
  // CLIP resize shorter edge to 224 + center crop, RGB normalization.
  const {data,info}=await sharp(image).flatten({background:'white'}).toColorspace('srgb')
    .resize(SIZE,SIZE,{fit:'cover',position:'centre',kernel:'cubic'}).removeAlpha().raw()
    .toBuffer({resolveWithObject:true});
  if(info.channels!==3)throw new Error('CLIP preprocessing produced non-RGB pixels');
  const pixels=SIZE*SIZE,tensor=new Float32Array(3*pixels);
  for(let c=0;c<3;c++)for(let i=0;i<pixels;i++)tensor[c*pixels+i]=(data[i*3+c]/255-MEAN[c])/STD[c];
  return new ort.Tensor('float32',tensor,[1,3,SIZE,SIZE]);
}
export function rankClipImage(vector:Float32Array,embeddings:Float32Array,labels:string[],scale:number):ClipRank[]{
  if(vector.length!==DIM||embeddings.length!==DIM*labels.length)return [];
  let norm=0;for(const x of vector){if(!Number.isFinite(x))return [];norm+=x*x;}
  norm=Math.sqrt(norm);if(norm<1e-10)return [];
  const logits=labels.map((_,i)=>{let sum=0;for(let j=0;j<DIM;j++)sum+=vector[j]*embeddings[i*DIM+j];return (sum/norm)*scale;});
  const max=Math.max(...logits),denom=logits.reduce((s,x)=>s+Math.exp(x-max),0);
  return labels.map((label,i)=>({label,prob:Math.exp(logits[i]-max)/denom})).sort((a,b)=>b.prob-a.prob);
}
export async function recognizeWithClip(image:Buffer,labels:string[],original:SceneRecognitionResult):Promise<SceneRecognitionResult>{
  if(!isEnabled()||busy)return original;
  // No queue or parallel model work. Do not await model download/init from a
  // gameplay response; a cold instance uses the normal classifier until ready.
  if(!loaded){void load(labels);return original;}
  busy=true;
  try{
    const {session,embeddings,logitScale}=loaded;
    const tensor=await clipPixelTensor(image);
    const outputs=await session.run({pixel_values:tensor});
    const emb=outputs.image_embeds?.data;
    if(!(emb instanceof Float32Array))return original;
    return chooseClipGuess(original,rankClipImage(emb,embeddings,labels,logitScale));
  }catch{return original;}
  finally{busy=false;}
}
