export interface SceneInkBox {
  minX: number; maxX: number; minY: number; maxY: number; inkPixels: number;
}
export interface RankedLabel { label: string; prob: number; idx: number }
export interface SceneRecognitionResult {
  text: string; categories: string[]; confidence: number; isCombo: boolean;
}
export interface SceneRecognitionOptions {
  maxModelCalls?: number; budgetMs?: number;
  formatLabel?: (label: string) => string;
  acceptLabel?: (label: string) => boolean;
}
type Axis = 'x' | 'y';
interface Split { boxes: [SceneInkBox, SceneInkBox]; quality: number }
interface Proposal { boxes: SceneInkBox[]; quality: number }
const boxW = (box: SceneInkBox) => box.maxX - box.minX + 1;
const boxH = (box: SceneInkBox) => box.maxY - box.minY + 1;
const boxKey = (b: SceneInkBox) => `${b.minX},${b.maxX},${b.minY},${b.maxY}`;
function measure(ink: Uint8Array, width: number, limits: SceneInkBox): SceneInkBox {
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1, inkPixels = 0;
  for (let y = limits.minY; y <= limits.maxY; y++) {
    for (let x = limits.minX; x <= limits.maxX; x++) {
      if (!ink[y * width + x]) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y); inkPixels++;
    }
  }
  return { minX, maxX, minY, maxY, inkPixels };
}
// A whitespace or narrow-ink valley, not arbitrary half-canvas tiles.
// Narrow touching strokes are allowed; overlapping objects are not reliably
// separable this way, so we do not claim general instance masks.
function bestSplit(ink: Uint8Array, width: number, box: SceneInkBox, axis: Axis, minimumInk: number): Split | null {
  const span = axis === 'x' ? boxW(box) : boxH(box);
  if (span < 32 || box.inkPixels < 2 * minimumInk) return null;
  const start = axis === 'x' ? box.minX : box.minY;
  const projection = new Uint32Array(span);
  for (let y = box.minY; y <= box.maxY; y++) for (let x = box.minX; x <= box.maxX; x++)
    if (ink[y * width + x]) projection[(axis === 'x' ? x : y) - start]++;
  let total = 0, peak = 0;
  for (const n of projection) { total += n; peak = Math.max(peak, n); }
  if (!peak) return null;
  const maxInk = Math.max(1, Math.floor(peak * 0.12));
  const scanStart = Math.max(8, Math.floor(span * 0.16));
  const scanEnd = Math.min(span - 9, Math.ceil(span * 0.84));
  let best: Split | null = null;
  for (let i = scanStart; i <= scanEnd;) {
    if (projection[i] > maxInk) { i++; continue; }
    let j = i + 1;
    while (j <= scanEnd && projection[j] <= maxInk) j++;
    const gap = j - i;
    if (gap < 2) { i = j; continue; }
    const cut = start + Math.floor((i + j - 1) / 2);
    const left = measure(ink, width, axis === 'x' ? { ...box, maxX: cut } : { ...box, maxY: cut });
    const right = measure(ink, width, axis === 'x' ? { ...box, minX: cut + 1 } : { ...box, minY: cut + 1 });
    const viable = (b: SceneInkBox) => b.inkPixels >= minimumInk && Math.min(boxW(b), boxH(b)) >= 9 && Math.max(boxW(b), boxH(b)) >= 16;
    if (viable(left) && viable(right)) {
      const valleyMean = projection.slice(i,j).reduce((a,b) => a+b,0) / gap;
      const balance = Math.min(left.inkPixels,right.inkPixels) / Math.max(1,total);
      const quality = Math.min(1, gap / Math.max(3, span * .12)) * .55 + (1 - valleyMean / peak) * .35 + balance * .2;
      if (!best || quality > best.quality) best = { boxes:[left,right], quality };
    }
    i = j;
  }
  return best;
}
export function proposeSceneRegions(ink:Uint8Array,width:number,height:number,full:SceneInkBox): Proposal[] {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width<=0 || height<=0 || width*height!==ink.length || ink.length>262144 || ![full.minX,full.maxX,full.minY,full.maxY,full.inkPixels].every(Number.isInteger) || full.minX<0 || full.minY<0 || full.maxX>=width || full.maxY>=height || full.minX>full.maxX || full.minY>full.maxY) return [];
  const minimum = Math.max(18, Math.ceil(full.inkPixels * .09));
  const roots = (['x','y'] as const).map(a=>bestSplit(ink,width,full,a,minimum)).filter((s):s is Split=>!!s).sort((a,b)=>b.quality-a.quality);
  const proposals: Proposal[] = [];
  for(const root of roots){
    proposals.push(root);
    let best: Proposal|null=null;
    for(let i=0;i<2;i++) for(const axis of ['x','y'] as const){
      const sub=bestSplit(ink,width,root.boxes[i],axis,minimum);
      if(!sub)continue;
      const boxes=i===0?[...sub.boxes,root.boxes[1]]:[root.boxes[0],...sub.boxes];
      const quality=Math.min(root.quality,sub.quality);
      if(!best||quality>best.quality)best={boxes,quality};
    }
    if(best)proposals.push(best);
  }
  const seen=new Set<string>();
  return proposals.filter(p=>{const key=p.boxes.map(boxKey).sort().join('|');if(seen.has(key))return false;seen.add(key);return true;});
}
const cx=(b:SceneInkBox)=>(b.minX+b.maxX)/2;
const cy=(b:SceneInkBox)=>(b.minY+b.maxY)/2;
function phrase(entries:{ label:string; box:SceneInkBox }[],format:(s:string)=>string):string{
  if(entries.length===2){
    const [a,b]=entries;const dx=Math.abs(cx(a.box)-cx(b.box)),dy=Math.abs(cy(a.box)-cy(b.box));
    if(dy>dx*1.15){const [upper,lower]=[a,b].sort((l,r)=>cy(l.box)-cy(r.box));return `${format(upper.label)} above ${lower.label}`;}
    if(dx>dy*1.15){const [left,right]=[a,b].sort((l,r)=>cx(l.box)-cx(r.box));return `${format(left.label)} next to ${right.label}`;}
  }
  return entries.map((e,i)=>i===0?format(e.label):e.label).join(', ').replace(/, ([^,]+)$/,' and $1');
}
export async function recognizeScene(ink:Uint8Array,width:number,height:number,full:SceneInkBox,fullRanked:RankedLabel[],score:(box:SceneInkBox)=>Promise<RankedLabel[]>,opts:SceneRecognitionOptions={}):Promise<SceneRecognitionResult|null>{
  const format=opts.formatLabel??(s=>s.charAt(0).toUpperCase()+s.slice(1));
  const allowed=opts.acceptLabel??(()=>true);
  const reliable=(r:RankedLabel[],minimum:number):RankedLabel|null=>{
    // Probabilities are raw model softmax scores, NOT calibrated certainty.
    const top=r[0],second=r[1];
    return top&&allowed(top.label)&&Number.isFinite(top.prob)&&top.prob>=minimum&&top.prob<=1&&top.prob-(second?.prob??0)>=.045?top:null;
  };
  if(full.inkPixels<12)return null;
  const fullTop=reliable(fullRanked,.20);
  const fallback=():SceneRecognitionResult|null=>fullTop?{text:format(fullTop.label),categories:[fullTop.label],confidence:fullTop.prob,isCombo:false}:null;
  const proposals=proposeSceneRegions(ink,width,height,full);
  const limit=Math.max(0,Math.min(12,Math.floor(opts.maxModelCalls??8)));
  const deadline=Date.now()+Math.max(0,Math.min(3000,opts.budgetMs??1200));
  let calls=0;
  const cache=new Map<string,RankedLabel[]>();
  let best:{result:SceneRecognitionResult;utility:number}|null=null;
  for(const p of proposals){
    if(Date.now()>=deadline||p.boxes.filter(b=>!cache.has(boxKey(b))).length+calls>limit)continue;
    const entries:{label:string;box:SceneInkBox;prob:number}[]=[];
    let complete=true;
    for(const box of p.boxes){
      const key=boxKey(box);let ranked=cache.get(key);
      if(!ranked){
        if(Date.now()>=deadline||calls>=limit){complete=false;break;}
        calls++;
        try{ ranked=await score(box); }catch{ ranked=[]; }
        cache.set(key,ranked);
      }
      const top=reliable(ranked,.26);
      if(!top){complete=false;break;}
      entries.push({label:top.label,prob:top.prob,box});
    }
    if(!complete||entries.length!==p.boxes.length||new Set(entries.map(e=>e.label)).size!==entries.length)continue;
    // In a split sketch, adjacent parts of the same weather spiral may
    // classify as both hurricane and tornado. Keep strongest evidence in
    // this closely related family, not two names for one likely object.
    const weather=entries.filter(e=>e.label==='hurricane'||e.label==='tornado');
    if(weather.length>1){
      const keep=[...weather].sort((a,b)=>b.prob-a.prob)[0];
      for(let i=entries.length-1;i>=0;i--)if(weather.includes(entries[i])&&entries[i]!==keep)entries.splice(i,1);
    }
    if(entries.length<2)continue;
    const average=entries.reduce((n,e)=>n+e.prob,0)/entries.length;
    const weakest=Math.min(...entries.map(e=>e.prob));
    if(fullTop && (average<fullTop.prob*.90 || (fullTop.prob>=.65 && weakest<.48)))continue;
    const utility=average*.7+weakest*.3+.075*(entries.length-2)+.08*p.quality;
    if(!best||utility>best.utility)best={utility,result:{text:phrase(entries,format),categories:entries.map(e=>e.label),confidence:weakest,isCombo:true}};
  }
  return best?.result??fallback();
}
