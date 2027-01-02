import {describe,it,expect,vi} from 'vitest';
import {drawingCategories,buildSpatialArtwork} from '../../server/spatialArtwork.js';
import {generateBotDrawingForText,generateBotDrawingSyncFromBank,pickBundledQuickDrawSketch,renderQuickDrawPngBuffer} from '../../server/quickdrawEngine.js';
import {planSceneComposition} from '../../server/sceneComposition.js';
import {matchQuickDrawCategories} from '../../shared/quickdrawCatalog.js';
import {validateSubmittedImage} from '../../server/imageValidation.js';

const samples:[string,string[]][]=[
 ['Elephant in a hot air balloon',['elephant','hot air balloon']],
 ['Elephants bouncing on a jumping mat',['elephant','trampoline']],
 ['Squirrel playing saxophone',['squirrel','saxophone']],
 ['Fish with a breathing tube',['fish','snorkel']],
 ['Rabbit inside a hot-air balloon',['rabbit','hot air balloon']],
 ['Panda on a trampoline',['panda','trampoline']],
 ['Cat playing a bass horn',['cat','tuba']],
 ['Shark wearing a snorkel',['shark','snorkel']],
 ['Penguin blowing trumpet',['penguin','trumpet']],
 ['Campfire inside a tent',['campfire','tent']],
 ['Campfire and a tent',['campfire','tent']],
 ['Tent and trampoline',['tent','trampoline']],
 ['Cat, trampoline and tuba',['cat','trampoline','tuba']],
 ['Tuba',['tuba']],
 ['Trampoline',['trampoline']],
];
describe('offline relational compositor',()=>{
 it.each(samples)('renders both requested objects in %s with bounded authored geometry',async(prompt,expected)=>{
  expect(drawingCategories(prompt)).toEqual(expected);
  const art=buildSpatialArtwork(prompt,expected,c=>pickBundledQuickDrawSketch(c,()=>0));
  expect(art).not.toBeNull();
  for(const s of art!){
    expect(s.points.length).toBeGreaterThan(1);
    expect(s.points.every(([x,y])=>Number.isFinite(x)&&Number.isFinite(y)&&x>=0&&x<=100&&y>=0&&y<=75)).toBe(true);
  }
  const sync=generateBotDrawingSyncFromBank(prompt,()=>0);
  const asyncResult=await generateBotDrawingForText(prompt,()=>.8);
  expect(sync.categories).toEqual(expected);
  expect(asyncResult.categories).toEqual(expected);
  expect(validateSubmittedImage(sync.png,'image/png')).toEqual({ok:true,mime:'image/png',width:1024,height:768,isBlank:false});
  expect(sync.png.equals(asyncResult.png)).toBe(true);
 });
 it('keeps neutral conjunctions side by side and explicit containment distinct',()=>{
  const get=()=>{throw Error('No bank lookup expected')};
  const beside=buildSpatialArtwork('Campfire next to tent',['campfire','tent'],get)!;
  const inside=buildSpatialArtwork('Campfire inside tent',['campfire','tent'],get)!;
  expect(Math.max(...beside[0].points.map(p=>p[0]))).toBeLessThan(50);
  expect(Math.min(...beside.at(-1)!.points.map(p=>p[0]))).toBeGreaterThan(50);
  expect(Math.min(...inside.at(-1)!.points.map(p=>p[0]))).toBeGreaterThan(35);
  expect(Math.max(...inside.at(-1)!.points.map(p=>p[0]))).toBeLessThan(60);
  expect(generateBotDrawingSyncFromBank('Campfire and tent').png.equals(generateBotDrawingSyncFromBank('Campfire inside tent').png)).toBe(false);
 });
 it.each(['Coffee and donut','Blue bicycle','Cat on a skateboard'])('preserves the prior ordinary bank path for %s',prompt=>{
   const cats=matchQuickDrawCategories(prompt);
   const old=renderQuickDrawPngBuffer(cats.map(c=>pickBundledQuickDrawSketch(c,()=>.8)),()=>.8,planSceneComposition(prompt,cats));
   expect(generateBotDrawingSyncFromBank(prompt,()=>.8).png.equals(old)).toBe(true);
 });
 it('never uses the bank for authored missing categories, or fetches for composed scenes',()=>{
  const fetch=vi.spyOn(globalThis,'fetch').mockRejectedValue(Error('offline only'));
  const bank=vi.fn(()=>{throw Error('No bank asset should be required')});
  try{
   for(const [prompt,cats] of samples.filter(([_,cats])=>cats.length<3)){
    expect(buildSpatialArtwork(prompt,cats,bank)).not.toBeNull();
    expect(validateSubmittedImage(generateBotDrawingSyncFromBank(prompt).png,'image/png').ok).toBe(true);
   }
   expect(bank).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();
  }finally{fetch.mockRestore();}
 });
});
