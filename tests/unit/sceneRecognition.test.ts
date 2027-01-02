import {describe,it,expect} from 'vitest';
import {recognizeScene,proposeSceneRegions,type SceneInkBox,type RankedLabel} from '../../server/sceneRecognition.js';
const W=256,H=192;
interface Mark {x:number;y:number;label:string;kind?:'circle'|'triangle'|'box'}
function fixture(marks:Mark[],touch=false){
  const ink=new Uint8Array(W*H);
  const point=(x:number,y:number)=>{if(x>=0&&x<W&&y>=0&&y<H)ink[y*W+x]=255;};
  const line=(ax:number,ay:number,bx:number,by:number)=>{let n=Math.max(Math.abs(bx-ax),Math.abs(by-ay));for(let i=0;i<=n;i++)point(Math.round(ax+(bx-ax)*i/Math.max(1,n)),Math.round(ay+(by-ay)*i/Math.max(1,n)));};
  for(const m of marks){const {x,y}=m;if(m.kind==='triangle'){line(x,y-18,x-18,y+18);line(x-18,y+18,x+18,y+18);line(x+18,y+18,x,y-18);}else if(m.kind==='circle'){for(let t=0;t<Math.PI*2;t+=.025)point(Math.round(x+18*Math.cos(t)),Math.round(y+18*Math.sin(t)));}else{line(x-18,y-18,x+18,y-18);line(x+18,y-18,x+18,y+18);line(x+18,y+18,x-18,y+18);line(x-18,y+18,x-18,y-18);}}
  if(touch&&marks.length===2)line(marks[0].x+18,marks[0].y,marks[1].x-18,marks[1].y);
  const full:SceneInkBox={minX:W,maxX:-1,minY:H,maxY:-1,inkPixels:0};
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(ink[y*W+x]){full.minX=Math.min(full.minX,x);full.maxX=Math.max(full.maxX,x);full.minY=Math.min(full.minY,y);full.maxY=Math.max(full.maxY,y);full.inkPixels++;}
  return {ink,full};
}
const rank=(label:string,prob=.84):RankedLabel[]=>[{label,prob,idx:1},{label:'alternative',prob:.08,idx:2}];
function oracle(marks:Mark[]){return async(b:SceneInkBox)=>{const found=marks.filter(m=>m.x>=b.minX&&m.x<=b.maxX&&m.y>=b.minY&&m.y<=b.maxY);return found.length===1?rank(found[0].label):rank('unknown',.11);};}
const run=(marks:Mark[],touch=false)=>{const {ink,full}=fixture(marks,touch);return recognizeScene(ink,W,H,full,rank('unknown',.11),oracle(marks));};
describe('scene proposals and conservative control (mock ranked labels)',()=>{
  it('finds horizontal and vertical two-object layouts and spatial wording',async()=>{
    const h=await run([{x:55,y:90,label:'cat'},{x:175,y:90,label:'pizza'}]);expect(h?.categories).toEqual(['cat','pizza']);expect(h?.text).toBe('Cat next to pizza');
    const v=await run([{x:120,y:40,label:'moon',kind:'circle'},{x:120,y:145,label:'house'}]);expect(v?.categories).toEqual(['moon','house']);expect(v?.text).toBe('Moon above house');
  });
  it('identifies three objects in a two-dimensional L layout',async()=>{
    const marks:Mark[]=[{x:45,y:40,label:'moon',kind:'circle'},{x:178,y:40,label:'kite',kind:'triangle'},{x:45,y:144,label:'house'}];
    const {ink,full}=fixture(marks);expect(proposeSceneRegions(ink,W,H,full).some(p=>p.boxes.length===3)).toBe(true);
    const result=await run(marks);expect(result?.isCombo).toBe(true);expect(new Set(result?.categories)).toEqual(new Set(['moon','kite','house']));
  });
  it('allows a thin touching stroke but not arbitrary half-canvas cuts',async()=>{
    const result=await run([{x:45,y:90,label:'cat'},{x:175,y:90,label:'pizza'}],true);expect(result?.categories).toEqual(['cat','pizza']);
  });
  it('does not convert disconnected subregions with same label into two objects',async()=>{
    const marks=[{x:45,y:90,label:'bicycle'},{x:175,y:90,label:'bicycle'}];const {ink,full}=fixture(marks);
    const r=await recognizeScene(ink,W,H,full,rank('bicycle',.91),oracle(marks));expect(r?.categories).toEqual(['bicycle']);expect(r?.isCombo).toBe(false);
  });
  it('keeps a strong full prediction rather than uncertain fragments',async()=>{
    const {ink,full}=fixture([{x:45,y:90,label:'cat'},{x:175,y:90,label:'pizza'}]);let n=0;
    const r=await recognizeScene(ink,W,H,full,rank('bicycle',.92),async()=>rank(n++%2===0?'cat':'pizza',.31));expect(r?.categories).toEqual(['bicycle']);
  });
  it('abstains on low certainty or rejected labels',async()=>{
    const {ink,full}=fixture([{x:45,y:90,label:'cat'},{x:175,y:90,label:'pizza'}]);
    const r=await recognizeScene(ink,W,H,full,rank('unknown',.11),async()=>rank('noise',.14));expect(r).toBeNull();
    const rejected=await recognizeScene(ink,W,H,full,rank('excluded',.99),async()=>rank('excluded',.99),{acceptLabel:l=>l!=='excluded'});expect(rejected).toBeNull();
  });
  it('does not repeat two closely related storm labels beside a separate object',async()=>{
    const r=await run([{x:45,y:45,label:'hurricane'},{x:175,y:45,label:'barn'},{x:45,y:145,label:'tornado'}]);
    expect(r?.categories).toContain('barn');
    expect(r?.categories.filter(x=>x==='hurricane'||x==='tornado')).toHaveLength(1);
  });
  it('limits crop evaluations and handles scorer failure',async()=>{
    const {ink,full}=fixture([{x:45,y:45,label:'a'},{x:175,y:45,label:'b'},{x:45,y:145,label:'c'}]);let calls=0;
    const r=await recognizeScene(ink,W,H,full,rank('unknown',.11),async()=>{calls++;throw new Error('scorer unavailable');},{maxModelCalls:2});expect(r).toBeNull();expect(calls).toBeLessThanOrEqual(2);
    calls=0;await recognizeScene(ink,W,H,full,rank('cat',.80),async()=>{calls++;return rank('cat');},{budgetMs:0});expect(calls).toBe(0);
  });
});
