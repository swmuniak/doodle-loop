import { describe, expect, it } from 'vitest';
import { planSceneComposition } from '../../server/sceneComposition.js';
import { renderQuickDrawPngBuffer,pickBundledQuickDrawSketch,generateBotDrawingForText,getQuickDrawEngineHealth,fallbackGuessFromRanking } from '../../server/quickdrawEngine.js';
import { validateSubmittedImage } from '../../server/imageValidation.js';
import { QUICKDRAW_COMBO_PROMPTS } from '../../shared/quickdrawCatalog.js';
describe('local scene composition',()=>{
 it('places subject above skateboard or bicycle, and accessory above wearer',()=>{
   for(const [text,cats] of [['Cat on a skateboard',['cat','skateboard']],['Bear riding a bicycle',['bear','bicycle']]] as [string,string[]][]){
     const p=planSceneComposition(text,cats)!;
     expect(p.relation).toBe('on');
     expect(p.boxes[0].y+p.boxes[0].h).toBeLessThan(p.boxes[1].y+12);
     expect(p.paintOrder).toEqual([1,0]);
   }
   const p=planSceneComposition('Frog wearing a crown',['frog','crown'])!;
   expect(p.relation).toBe('wearing');expect(p.boxes[1].y+p.boxes[1].h).toBeLessThan(p.boxes[0].y);
 });
 it('places foreground items on a bottom row with sky elements high in three-object scenes',()=>{
   const p=planSceneComposition('Moon, owl and lighthouse',['moon','owl','lighthouse'])!;
   expect(p.boxes[0].y+p.boxes[0].h).toBeLessThan(p.boxes[1].y);
   expect(p.boxes[1].x).toBeLessThan(p.boxes[2].x);
   expect(new Set(p.paintOrder).size).toBe(3);
 });
 it('generates a real bot scene locally without fetching and exposes bank coverage',async()=>{
   const original=globalThis.fetch;
   globalThis.fetch=async()=>{throw new Error('Runtime download forbidden')};
   try {
     const r=await generateBotDrawingForText('Cat on a skateboard',()=>0.8);
     expect(r.categories).toEqual(['cat','skateboard']);
     expect(validateSubmittedImage(r.png,'image/png').ok).toBe(true);
     expect(getQuickDrawEngineHealth().bankSketches).toBe(11730);
     expect(getQuickDrawEngineHealth().recognitionMode).toBe('scene');
   } finally {globalThis.fetch=original;}
 });
 it('makes a genuine guess even when the best eligible category has very low confidence',()=>{
    const r=fallbackGuessFromRanking([{label:'line',prob:.7},{label:'cat',prob:.03}],()=>0);
    expect(r.text).toBe('Cat');expect(r.categories).toEqual(['cat']);expect(r.confidence).toBe(.03);
    expect(fallbackGuessFromRanking([],()=>0).categories).toHaveLength(1);
 });
 it('maps every curated combo to bounded, valid, nonempty placements and renders examples',()=>{
   for(const {text,categories} of QUICKDRAW_COMBO_PROMPTS) {
     const p=planSceneComposition(text,categories)!;
     expect(p.boxes.length).toBe(categories.length);
     for(const b of p.boxes){expect(b.x).toBeGreaterThanOrEqual(0);expect(b.y).toBeGreaterThanOrEqual(0);expect(b.x+b.w).toBeLessThanOrEqual(1024);expect(b.y+b.h).toBeLessThanOrEqual(768);expect(b.w).toBeGreaterThan(50);expect(b.h).toBeGreaterThan(50);}
   }
   for(const [text,cats] of [['Cat on a skateboard',['cat','skateboard']],['Duck in a bathtub',['duck','bathtub']],['Moon, owl and lighthouse',['moon','owl','lighthouse']]] as [string,string[]][]){
      const png=renderQuickDrawPngBuffer(cats.map(c=>pickBundledQuickDrawSketch(c,()=>0)),()=>0,planSceneComposition(text,cats)!);
      const validation=validateSubmittedImage(png,'image/png');expect(validation.ok).toBe(true);if(validation.ok)expect(validation.isBlank).toBe(false);
   }
 });
});
