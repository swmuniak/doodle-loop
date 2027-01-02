import type { SceneInkBox, RankedLabel, SceneRecognitionResult } from './sceneRecognition.js';

export interface ColorMask { ink: Uint8Array; box: SceneInkBox; group: number }
function bounds(mask: Uint8Array,w:number,h:number):SceneInkBox {
  const b = { minX:w,maxX:-1,minY:h,maxY:-1,inkPixels:0 };
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) if(mask[y*w+x]){
    b.minX=Math.min(b.minX,x); b.maxX=Math.max(b.maxX,x); b.minY=Math.min(b.minY,y); b.maxY=Math.max(b.maxY,y); b.inkPixels++;
  }
  return b;
}
function thickInterior(mask: Uint8Array,w:number,h:number) {
  let count=0;
  for(let y=2;y<h-2;y++) for(let x=2;x<w-2;x++){
    const i=y*w+x;
    if(mask[i]&&mask[i-2]&&mask[i+2]&&mask[i-2*w]&&mask[i+2*w]&&mask[i-w-1]&&mask[i-w+1]&&mask[i+w-1]&&mask[i+w+1])count++;
  }
  return count;
}
/** Filled shapes are unlike the classifier's stroke training images.
 * Keep boundaries, thin details and white holes; do not skeletonize ordinary pencil marks. */
export function outlineDense(mask:Uint8Array,w:number,h:number):Uint8Array|null {
  const b=bounds(mask,w,h);
  if(b.inkPixels<100 || thickInterior(mask,w,h)<b.inkPixels*.22)return null;
  const out=new Uint8Array(mask.length);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x;
    if(!mask[i])continue;
    if(x<2||y<2||x>=w-2||y>=h-2||!mask[i-2]||!mask[i+2]||!mask[i-2*w]||!mask[i+2*w]||!mask[i-w-1]||!mask[i-w+1]||!mask[i+w-1]||!mask[i+w+1])out[i]=255;
  }
  return out;
}
function hueGroup(r:number,g:number,b:number):number {
  const max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min;
  if(d<38||max<60)return 0;
  let hue=max===r?(g-b)/d:max===g?2+(b-r)/d:4+(r-g)/d;
  hue=(hue*60+360)%360;
  return 1+Math.floor(((hue+15)%360)/45);
}
export function colorMasks(rgba:Uint8Array,ink:Uint8Array,w:number,h:number):ColorMask[]{
  const full=bounds(ink,w,h);
  const masks=Array.from({length:9},()=>new Uint8Array(ink.length));
  for(let i=0;i<ink.length;i++){
    if(ink[i]<60)continue;
    const [r,g,b,a]=rgba.subarray(i*4,i*4+4);
    if(a<100)continue;
    // Reject pale anti-aliasing bordering colored strokes, not the white paper.
    if(Math.max(r,g,b)>235&&Math.min(r,g,b)>205)continue;
    masks[hueGroup(r,g,b)][i]=255;
  }
  const result=masks.map((m,group)=>({ink:m,box:bounds(m,w,h),group})).filter(({box})=>box.inkPixels>=Math.max(55,full.inkPixels*.12)&&box.maxX-box.minX>=14&&box.maxY-box.minY>=14).sort((a,b)=>b.box.inkPixels-a.box.inkPixels);
  return result.length>=2&&result.some(m=>m.group>0)?result.slice(0,3):[];
}
/** One alternate contour view for dense filled art only. Color borders
 * retain details lost in a monochrome silhouette. Crop color separations
 * can falsely identify components of a single object, so we intentionally
 * do not compose guesses from individual color masks. */
export async function recognizeColorScene(rgba:Uint8Array,ink:Uint8Array,w:number,h:number,full:SceneInkBox,
  original:SceneRecognitionResult|null,score:(mask:Uint8Array,box:SceneInkBox)=>Promise<RankedLabel[]>,
  allowed:(label:string)=>boolean,format:(label:string)=>string):Promise<SceneRecognitionResult|null>{
  if(original?.isCombo|| (original && original.confidence>=.80))return original;
  const outline=outlineDense(ink,w,h);
  if(!outline)return original;
  for(const group of colorMasks(rgba,ink,w,h)){
    const edge=outlineDense(group.ink,w,h)??group.ink;
    for(let i=0;i<edge.length;i++)if(edge[i])outline[i]=255;
  }
  let ranking:RankedLabel[];
  try { ranking=await score(outline,full); } catch { return original; }
  const top=ranking[0];
  if(top&&allowed(top.label)&&top.prob>=.42&&top.prob-(ranking[1]?.prob??0)>=.08&&(!original||top.prob>original.confidence+.10)){
    return {text:format(top.label),categories:[top.label],confidence:top.prob,isCombo:false};
  }
  return original;
}
