// Reusable, deterministic, original doodle shapes; all coordinates and colors
// are authored here, never model/user executable input. Logical canvas 100x75.
import { matchQuickDrawCategories } from '../shared/quickdrawCatalog.js';
import type {QuickDrawDrawing} from './quickdrawEngine.js';
export type Point=[number,number];
export type ArtShape={points:Point[];fill?:string;stroke?:string;width:number};
const ink='#17283A',gray='#9CA6B2',brown='#B37D46',tan='#F2CC92',gold='#E2A72D',red='#D94E43',blue='#3D86C4',cyan='#55C6D4',green='#54A86C',white='#FFFFFF';
const poly=(points:Point[],fill?:string,stroke:string|undefined=ink,width=.9):ArtShape=>({points:[...points,points[0]],fill,stroke,width});
const line=(points:Point[],stroke=ink,width=.9):ArtShape=>({points,stroke,width});
const oval=(x:number,y:number,rx:number,ry:number,fill?:string,stroke=ink,width=.9):ArtShape=>poly(Array.from({length:48},(_,i)=>[x+rx*Math.cos(i*Math.PI/24),y+ry*Math.sin(i*Math.PI/24)] as Point),fill,stroke,width);
const bezier=(start:Point,segments:Array<[Point,Point,Point]>)=>{
  const out:Point[]=[start];let p=start;
  for(const [a,b,end] of segments){for(let i=1;i<=16;i++){const t=i/16,m=1-t;out.push([m*m*m*p[0]+3*m*m*t*a[0]+3*m*t*t*b[0]+t*t*t*end[0],m*m*m*p[1]+3*m*m*t*a[1]+3*m*t*t*b[1]+t*t*t*end[1]]);}p=end;}
  return out;
};
const curve=(start:Point,segments:Array<[Point,Point,Point]>,stroke=ink,width=.9)=>line(bezier(start,segments),stroke,width);
const place=(shapes:ArtShape[],x:number,y:number,w:number,h=w)=>shapes.map(s=>({...s,points:s.points.map(([u,v])=>[x+u*w/100,y+v*h/100] as Point),width:Math.max(.36,s.width*Math.min(w,h)/100)}));
interface Actor {shapes:ArtShape[];mouth:Point;hand?:Point;}
const dot=(x:number,y:number)=>oval(x,y,1.8,2.3,ink,ink,.6);
function elephant():Actor{
  return {mouth:[86,48],hand:[65,76],shapes:[
    curve([16,58],[[[3,59],[5,72],[10,73]]],ink,2),
    poly([[19,62],[35,62],[34,91],[19,91]],gray,ink,1.5),
    poly([[53,64],[69,64],[72,91],[55,91]],gray,ink,1.5),
    oval(44,50,30,28,gray,ink,1.6),
    oval(69,40,22,23,gray,ink,1.6),
    oval(60,40,15,20,'#B8C0C8',ink,1.4),
    poly(bezier([84,41],[[[98,45],[98,72],[91,76]],[[82,83],[75,79],[78,72]],[[84,76],[88,69],[86,61]],[[82,56],[81,49],[84,41]]]),gray,ink,1.3),
    poly([[83,53],[97,53],[86,60]],white,ink,1.1),dot(78,33)
  ]};
}
function squirrel():Actor{
  return {mouth:[88,34],hand:[70,57],shapes:[
    poly(bezier([36,80],[[[7,80],[0,50],[20,43]],[[6,18],[29,3],[44,21]],[[55,40],[31,53],[51,70]],[[53,83],[44,91],[36,80]]]),brown,ink,1.8),
    curve([16,40],[[[38,33],[22,68],[42,72]]],ink,1.2),
    oval(56,64,22,26,brown,ink,1.6),oval(64,70,14,19,tan,ink,1.1),
    oval(60,86,23,8,brown,ink,1.3),
    oval(57,15,8,12,brown,ink,1.4),oval(75,16,7,11,brown,ink,1.4),
    oval(70,32,22,19,brown,ink,1.5),oval(81,39,12,8,tan,ink,1.1),
    dot(77,28),oval(90,34,3,2,ink),curve([88,40],[[[84,44],[80,43],[77,42]]],ink,1.2),
    curve([57,53],[[[64,62],[72,58],[73,52]]],ink,3)
  ]};
}
function aquatic(kind:string):Actor{
  const shark=kind==='shark', dolphin=kind==='dolphin', color=shark?'#889CAE':dolphin?'#76A8C4':'#E99C50';
  return {mouth:[91,49],shapes:[
    poly([[27,47],[5,28],[8,47],[4,66],[27,53]],color,ink,1.5),
    ...(shark||dolphin?[poly([[42,31],[53,12],[65,32]],color,ink,1.3)]:[poly([[38,33],[51,17],[57,33]],color,ink,1.3)]),
    oval(55,48,35,22,color,ink,1.6),
    ...(dolphin?[poly([[77,43],[97,43],[94,52],[78,53]],color,ink,1.1)]:[]),
    poly([[48,58],[42,78],[66,62]],color,ink,1.2),
    oval(76,41,5,5,white,ink,1),dot(77,41),curve([70,54],[[[79,60],[85,54],[91,49]]],ink,1.2),
    ...(!shark&&!dolphin?[curve([47,32],[[[55,40],[55,56],[47,64]]],ink,1.2),curve([61,32],[[[67,40],[67,56],[61,64]]],ink,1.2)]:[])
  ]};
}
function furry(kind:string):Actor {
  const cat=kind==='cat',rabbit=kind==='rabbit',dog=kind==='dog',panda=kind==='panda',mouse=kind==='mouse';
  const color=cat?'#D79C61':rabbit?'#D9D9D9':dog?brown:panda?white:gray;
  const ears:ArtShape[]=cat?[poly([[50,27],[46,4],[67,17]],color,ink,1.4),poly([[73,16],[88,3],[88,28]],color,ink,1.4)]:rabbit?[oval(53,10,7,16,color,ink,1.4),oval(75,10,7,17,color,ink,1.4)]:dog?[oval(49,31,8,23,brown,ink,1.5)]:[oval(52,17,mouse?13:9,mouse?13:9,panda?ink:color,ink,1.4),oval(82,17,mouse?12:9,mouse?12:9,panda?ink:color,ink,1.4)];
  return {mouth:[90,43],hand:[74,62],shapes:[
    ...(cat||mouse||dog?[curve([30,72],[[[7,70],[4,44],[17,36]]],color,5)]:[]),
    oval(48,64,24,25,color,ink,1.5),
    oval(37,87,13,7,color,ink,1.3),oval(62,87,13,7,color,ink,1.3),
    ...ears,oval(67,36,24,22,color,ink,1.6),
    ...(panda?[oval(76,32,7,9,ink)]:[]),
    oval(84,44,11,8,panda?white:tan,ink,1.1),dot(76,32),oval(91,42,3,2,ink),
    ...(cat||mouse?[line([[84,46],[98,50]],ink,1),line([[84,43],[98,43]],ink,1)]:[]),
    curve([58,55],[[[67,65],[70,65],[74,61]]],ink,3)
  ]};
}
function penguin():Actor{return {mouth:[91,34],hand:[71,59],shapes:[
  oval(50,56,24,34,ink,ink,1.5),oval(54,61,17,25,white,ink,1),
  oval(61,28,22,21,ink,ink,1.5),oval(68,30,14,14,white,ink,1),
  dot(76,28),poly([[82,30],[95,34],[82,39]],gold,ink,1.2),
  oval(39,88,13,6,gold,ink,1.3),oval(63,88,13,6,gold,ink,1.3),
  curve([66,47],[[[72,51],[76,57],[73,63]]],ink,6)
]};}
function actorFor(category:string):Actor|undefined{
  if(category==='elephant')return elephant();
  if(category==='squirrel')return squirrel();
  if(['fish','shark','dolphin'].includes(category))return aquatic(category);
  if(['cat','dog','rabbit','bear','panda','mouse'].includes(category))return furry(category);
  if(category==='penguin')return penguin();
}
const hotBalloon=():ArtShape[]=>[
  poly(bezier([50,3],[[[18,2],[4,22],[17,48]],[[23,60],[36,67],[41,75]],[[47,79],[53,79],[59,75]],[[67,64],[81,60],[84,44]],[[96,19],[77,2],[50,3]]]),red,ink,1.6),
  poly(bezier([50,3],[[[31,6],[27,29],[37,48]],[[44,62],[45,71],[44,77]],[[50,79],[54,79],[58,76]],[[55,65],[67,45],[67,27]],[[66,10],[58,4],[50,3]]]),gold,ink,1.25),
  line([[41,77],[36,93]],ink,1.6),line([[59,77],[64,93]],ink,1.6)
];
const basket=():ArtShape[]=>[poly([[5,12],[95,12],[85,75],[15,75]],brown,ink,2),poly([[2,8],[98,8],[98,20],[2,20]],tan,ink,2),...([25,45,65,85].flatMap(x=>[line([[x,23],[x>50?x-4:x+4,72]],ink,.8)])),line([[11,40],[89,40]],ink,1),line([[13,58],[87,58]],ink,1)];
const trampoline=():ArtShape[]=>[
  line([[16,50],[14,88],[23,88],[28,53]],ink,3),
  line([[74,53],[79,88],[88,88],[84,50]],ink,3),
  oval(50,46,47,19,blue,ink,2),oval(50,42,37,13,'#435A6C',ink,2),
  ...Array.from({length:7},(_,i)=>line([[14+i*12,47],[17+i*11,42]],gold,1.3)),
  curve([15,55],[[[35,65],[67,65],[86,55]]],ink,2)
];
const tent=():ArtShape[]=>[
  poly([[7,89],[47,6],[93,89]],green,ink,2),
  poly([[47,6],[69,89],[93,89]],'#337E4A',ink,1.6),
  poly([[32,89],[47,28],[69,89]],'#E1BD88',ink,1.6),
  line([[47,6],[9,97]],ink,1.1),line([[47,6],[96,97]],ink,1.1)
];
const fire=():ArtShape[]=>[
  poly([[6,82],[13,72],[91,88],[86,97]],brown,ink,1.5),
  poly([[6,88],[84,72],[92,83],[14,98]],brown,ink,1.5),
  poly(bezier([50,2],[[[57,23],[42,25],[63,43]],[[69,35],[73,30],[74,22]],[[90,44],[98,67],[74,82]],[[56,95],[29,91],[17,72]],[[4,53],[27,33],[28,18]],[[34,41],[40,33],[50,2]]]),red,ink,1.7),
  poly(bezier([48,37],[[[52,51],[43,55],[60,59]],[[69,52],[75,67],[64,78]],[[54,88],[36,81],[33,71]],[[27,58],[43,52],[48,37]]]),gold,ink,1.2)
];
const snorkel=():ArtShape[]=>[
  curve([4,73],[[[19,74],[35,79],[35,56]],[[36,40],[34,17],[35,4]]],ink,9),
  curve([4,73],[[[19,74],[35,79],[35,56]],[[36,40],[34,17],[35,4]]],cyan,5),
  poly([[30,2],[42,2],[42,15],[30,15]],red,ink,1.8)
];
const sax=():ArtShape[]=>[
  curve([7,8],[[[26,1],[35,10],[35,27]],[[38,46],[17,80],[35,86]],[[57,92],[73,73],[69,51]]],ink,15),
  curve([7,8],[[[26,1],[35,10],[35,27]],[[38,46],[17,80],[35,86]],[[57,92],[73,73],[69,51]]],gold,10),
  poly([[60,53],[55,36],[84,36],[77,53]],gold,ink,1.8),oval(69,36,15,5,'#966125',ink,1.5),
  line([[1,8],[15,9]],ink,4),...([31,44,57].map(y=>oval(33-(y-31)*.18,y,3,3,tan,ink,1)))
];
const trumpet=():ArtShape[]=>[
 line([[5,32],[27,32],[27,63],[73,63],[73,35],[27,35]],ink,7),line([[5,32],[27,32],[27,63],[73,63],[73,35],[27,35]],gold,4),
 poly([[72,35],[94,18],[94,49],[72,38]],gold,ink,1.7),
 ...([38,49,60].map(x=>line([[x,42],[x,20],[x+5,20]],ink,2)))
];
const tuba=():ArtShape[]=>[
 oval(51,62,31,30,gold,ink,2),oval(51,63,18,18,white,ink,2),
 curve([4,20],[[[26,20],[24,42],[22,60]]],gold,6),
 poly([[65,45],[58,7],[95,7],[82,48]],gold,ink,2),oval(77,8,19,6,'#966125',ink,1.8),
 ...([37,48,59].map(x=>line([[x,46],[x,23],[x+5,23]],ink,2)))
];
function bankArt(sketch:QuickDrawDrawing):ArtShape[]{
 const xs=sketch.flatMap(s=>s[0]),ys=sketch.flatMap(s=>s[1]);
 const minX=Math.min(...xs),minY=Math.min(...ys),spanX=Math.max(1,Math.max(...xs)-minX),spanY=Math.max(1,Math.max(...ys)-minY),sc=Math.min(90/spanX,90/spanY);
 return sketch.filter(s=>s[0].length>0).map(s=>line(s[0].map((x,i)=>[(x-minX)*sc+(100-spanX*sc)/2,(s[1][i]-minY)*sc+(100-spanY*sc)/2]),ink,2));
}
const extras:Record<string,()=>ArtShape[]>={trampoline,tuba};
const authored:Record<string,()=>ArtShape[]>={'hot air balloon':()=>[...hotBalloon(),...place(basket(),29,77,42,24)],tent,campfire:fire,saxophone:sax,trumpet,snorkel,...extras};
const normalize=(s:string)=>s.toLowerCase().replace(/[-_]/g,' ').replace(/\s+/g,' ').trim()
  .replace(/\b(?:hotair balloons?|hot air balloons?|balloon basket)\b/g,'hot air balloon')
  .replace(/\b(?:jumping mat|bouncing mat|trampolines)\b/g,'trampoline')
  .replace(/\b(?:snorkelling|snorkeling|breathing tube|snorkels)\b/g,'snorkel')
  .replace(/\b(?:saxophones?|saxes)\b/g,'saxophone')
  .replace(/\b(?:tubas|bass horn)\b/g,'tuba');
/** Keep custom, hand-authored objects outside the classifier's 345-label vocabulary. */
export function drawingCategories(prompt:string):string[]{
 const text=normalize(prompt);const extra=/\b(trampoline|tuba)\b/g;
 if(!extra.test(text))return matchQuickDrawCategories(text,3);
 extra.lastIndex=0; const pieces:string[]=[];let from=0;
 for(const m of text.matchAll(extra)){const start=m.index!;pieces.push(...matchQuickDrawCategories(text.slice(from,start),3),m[0]);from=start+m[0].length;}
 pieces.push(...matchQuickDrawCategories(text.slice(from),3));return [...new Set(pieces)].slice(0,3);
}
export function buildSpatialArtwork(prompt:string,cats:string[],getSketch:(cat:string)=>QuickDrawDrawing):ArtShape[]|null{
 const text=normalize(prompt);const [a,b]=cats;
 const fromBank=(cat:string)=>bankArt(getSketch(cat));
 const shape=(cat:string)=>authored[cat]?.() ?? actorFor(cat)?.shapes ?? fromBank(cat);
 if(cats.length===1&&extras[a])return place(shape(a),15,6,70,63);
 if(cats.length===3&&cats.some(c=>extras[c]))return [...place(shape(cats[0]),7,18,27,40),...place(shape(cats[1]),36,18,27,40),...place(shape(cats[2]),65,18,27,40)];
 if(cats.length!==2)return null;
 const actor=actorFor(a);
 const inside=/\b(?:inside|in|into|within)\b/.test(text);
 const on=/\b(?:on|onto|jumping|bouncing)\b/.test(text);
 const play=/\b(?:playing|plays|blowing|using)\b/.test(text);
 const withRel=/\b(?:with|wearing|using|holding|has)\b/.test(text);
 const beside=/\b(?:and|next to|beside|alongside)\b|&/.test(text);
 if(inside&&!beside&&b==='hot air balloon'){
  // A large striped envelope, suspended ropes, occupant, then wicker basket front.
  return [...place(hotBalloon(),19,2,62,48),line([[41.3,46.6],[33,57.8]],ink,1.2),line([[58.7,46.6],[67,57.8]],ink,1.2),...place(actor?.shapes??fromBank(a),36,36,28,29),...place(basket(),30,56,40,22)];
 }
 if(on&&!beside&&b==='trampoline'){
  return [...place(trampoline(),11,45,78,30),...place(actor?.shapes??fromBank(a),28,5,44,42),
    ...[25,72].flatMap(x=>[curve([x,34],[[[x-3,38],[x-3,41],[x,44]]],blue,.9),line([[x-5,39],[x-5,43]],blue,.8)])];
 }
 if(actor && play && !beside && ['saxophone','trumpet','tuba'].includes(b)){
  const ax=7,ay=9,aw=62,ah=62;const mouth:Point=[ax+actor.mouth[0]*aw/100,ay+actor.mouth[1]*ah/100];
  const instrument=shape(b), anchor:Point=b==='saxophone'?[7,8]:b==='trumpet'?[5,32]:[4,20];
  const iw=32,ih=43;
  const instrumentX=mouth[0]-anchor[0]*iw/100,instrumentY=mouth[1]-anchor[1]*ih/100;
  const shapes=[...place(actor.shapes,ax,ay,aw,ah),...place(instrument,instrumentX,instrumentY,iw,ih)];
  if(actor.hand) {
    const hand:Point=[ax+actor.hand[0]*aw/100,ay+actor.hand[1]*ah/100];
    const grip:Point=[instrumentX+iw*(b==='saxophone'?.33:.40),instrumentY+ih*.48];
    shapes.push(curve(hand,[[[hand[0]+6,hand[1]+2],[grip[0]-4,grip[1]+3],grip]],ink,1.5),oval(grip[0],grip[1],1.4,1.6,brown,ink,.7));
  }
  return shapes;
 }
 if(actor && ['fish','shark','dolphin'].includes(a)&&b==='snorkel'&&withRel&&!beside){
  const ax=7,ay=16,aw=78,ah=56;const mouth:Point=[ax+actor.mouth[0]*aw/100,ay+actor.mouth[1]*ah/100];
  const iw=33,ih=47;
  return [...place(actor.shapes,ax,ay,aw,ah),...place(snorkel(),mouth[0]-iw*.04,mouth[1]-ih*.73,iw,ih),
   oval(ax+aw*.76,ay+ah*.41,aw*.065,ah*.085,'#B6F4FA',ink,1),dot(ax+aw*.77,ay+ah*.41)];
 }
 if(b==='tent'&&inside&&!beside){
  return [...place(tent(),10,3,80,70),...place(shape(a),37,36,22,29)];
 }
 // For authored custom vocabulary, use visible independent objects when no
 // explicit semantic relationship is supported, rather than losing the noun.
 if(extras[a]||extras[b]||(beside&&['tent','campfire'].includes(a)&&['tent','campfire'].includes(b))){
  return [...place(shape(a),7,18,40,45),...place(shape(b),53,18,40,45)];
 }
 return null;
}
