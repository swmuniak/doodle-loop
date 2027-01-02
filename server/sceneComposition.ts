// Scene composition is local and deterministic for a given phrase, without a
// scene-generation service. Coordinates refer to the canonical 1024x768 canvas.
export interface SceneBox {
  x: number; y: number; w: number; h: number; sw: number;
  valign?: 'top' | 'center' | 'bottom';
  halign?: 'left' | 'center' | 'right';
}
export type SceneRelation = 'on' | 'under' | 'above' | 'wearing' | 'holding' | 'inside' | 'beside' | 'group';
export interface SceneLayout {
  relation: SceneRelation;
  boxes: SceneBox[];
  // Paint background/supports first. No category labels or answer text enter the image.
  paintOrder: number[];
}
const box = (x:number,y:number,w:number,h:number,sw=9.5, valign?:SceneBox['valign'],halign?:SceneBox['halign']):SceneBox =>
  ({x,y,w,h,sw,valign,halign});
const normalized = (text:string) => text.toLowerCase().replace(/[-_]/g,' ').replace(/\s+/g,' ').trim();
const riderSupports = new Set(['skateboard','bicycle','motorbike','rollerskates','roller coaster','school bus','cruise ship','horse','train','tractor']);
const handheld = new Set(['umbrella','parachute','sword','lollipop','megaphone','toothbrush','snorkel','binoculars','guitar','drums','saxophone','trumpet','pizza','donut','ice cream','birthday cake']);
const clothing = new Set(['hat','crown','bowtie','backpack','headphones','eyeglasses','helmet']);
const containers = new Set(['hot tub','bathtub','flying saucer','hot air balloon','basket','bucket','pool']);
function stacked(relation:'on'|'under'|'above',invert=false):SceneLayout {
  const top=box(250,55,524,434,10,'bottom'), bottom=box(132,492,760,234,10,'top');
  return {relation,boxes:invert?[bottom,top]:[top,bottom],paintOrder:invert?[0,1]:[1,0]};
}
export function planSceneComposition(prompt:string,categories:readonly string[]):SceneLayout|null {
  const count=categories.length;
  if(count<2 || count>3)return null;
  const text=normalized(prompt), first=categories[0].toLowerCase(),second=categories[1].toLowerCase();
  if(count===3) {
    // Compose a triangular group rather than three tiny horizontal thumbnails.
    // Put common overhead elements high, larger foreground objects lower.
    const high = new Set(['sun','moon','rainbow','cloud','airplane','helicopter','hot air balloon','crown','umbrella']);
    let top = categories.findIndex(cat=>high.has(cat.toLowerCase()));
    if(top<0)top=2;
    const foreground=[0,1,2].filter(i=>i!==top);
    const boxes:SceneBox[]=new Array(3);
    boxes[top]=box(298,40,428,294,9,'bottom');
    boxes[foreground[0]]=box(64,354,424,370,9,'top');
    boxes[foreground[1]]=box(536,354,424,370,9,'top');
    return {relation:'group',boxes,paintOrder:[top,...foreground]};
  }
  if(/\b(?:under|beneath|below)\b/.test(text))return stacked('under',true);
  if(/\b(?:above|over)\b/.test(text))return stacked('above');
  if(/\b(?:riding|on|driving)\b/.test(text)&&riderSupports.has(second))return stacked('on');
  if((/\b(?:wearing|with)\b/.test(text)&&clothing.has(second)) || (/\b(?:with|holding)\b/.test(text)&&['umbrella','parachute'].includes(second))) {
    // Top accessory kept separate enough for visual recognition, but centered
    // over the wearer. Bowties/eyeglasses/backpacks cannot reliably be attached
    // to arbitrary unoriented strokes; use a nearby accessory instead.
    if(['hat','crown','helmet','umbrella','parachute'].includes(second)){
      return {relation:'wearing',boxes:[box(215,330,594,395,10,'top'),box(290,45,444,267,9.5,'bottom')],paintOrder:[1,0]};
    }
    return {relation:'wearing',boxes:[box(76,108,562,580,10,'center','right'),box(660,260,294,290,9,'center','left')],paintOrder:[0,1]};
  }
  if(/\b(?:in|inside|into)\b/.test(text)&&containers.has(second)) {
    // Draw vessel low and occupant above its rim, not a second unrelated item.
    // No inferred exact occlusion/pose: leave strokes separable.
    return {relation:'inside',boxes:[box(276,70,472,382,10,'bottom'),box(150,458,724,268,10,'top')],paintOrder:[1,0]};
  }
  if(/\b(?:playing|holding|eating|stealing|with)\b/.test(text)&&handheld.has(second)){
    return {relation:'holding',boxes:[box(95,85,555,611,10,'center','right'),box(662,245,282,306,9,'center','left')],paintOrder:[0,1]};
  }
  // Ground/sky position cues even for noun-pair prompts.
  if(['sun','moon','rainbow','cloud','flying saucer','hot air balloon'].includes(second) && !['sun','moon','rainbow','cloud','flying saucer','hot air balloon'].includes(first))
    return stacked('under',true);
  if(['sun','moon','rainbow','cloud','flying saucer','hot air balloon'].includes(first) && !['sun','moon','rainbow','cloud','flying saucer','hot air balloon'].includes(second))
    return stacked('above');
  return {relation:'beside',boxes:[box(64,130,475,560,10,'bottom','right'),box(561,225,399,465,9.5,'bottom','left')],paintOrder:[0,1]};
}
