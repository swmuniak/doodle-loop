import { describe,it,expect } from 'vitest';
import sharp from 'sharp';
import { generateBotDrawingForText,classifyDrawingBuffer } from '../../server/quickdrawEngine.js';
import { matchQuickDrawCategories } from '../../shared/quickdrawCatalog.js';
import { colorMasks,outlineDense,recognizeColorScene } from '../../server/colorRecognition.js';

describe('bot drawing semantics and filled art preprocessing',()=>{
  it('maps idiomatic phrases and inflected nouns, not irrelevant random objects',async()=>{
    expect(matchQuickDrawCategories('Wizard of Oz')).toEqual(['tornado','house','rainbow']);
    expect(matchQuickDrawCategories('Rubber ducky')).toEqual(['duck']);
    expect(matchQuickDrawCategories('three ducklings')).toEqual(['duck']);
    expect(matchQuickDrawCategories('Starry night')).toEqual(['star','moon']);
    const unknown=await generateBotDrawingForText('xyzzzzqffff',()=>0.7);
    expect(unknown.categories).toEqual([]);
    expect((await sharp(unknown.png).metadata()).width).toBe(1024);
    // Unknown artwork is a question mark, independent of which category a random selector might choose.
    const other=await generateBotDrawingForText('xyzzzzqffff',()=>0.3);
    expect(unknown.png.equals(other.png)).toBe(true);
  });
  it('renders a recognizable duck independent of random bank selection',async()=>{
    const r=await generateBotDrawingForText('Rubber ducky',()=>.8);
    const r2=await generateBotDrawingForText('Rubber ducky',()=>.2);
    expect(r.categories).toEqual(['duck']);
    expect(r.png.equals(r2.png)).toBe(true);
    const guess=await classifyDrawingBuffer(r.png);
    expect(guess.categories).toContain('duck');
  },15000);
  it('retains the original guess when the alternate model scorer fails',async()=>{
    const w=64,h=64,ink=new Uint8Array(w*h),rgba=new Uint8Array(w*h*4).fill(255);
    for(let y=8;y<56;y++)for(let x=8;x<56;x++){ink[y*w+x]=255;rgba.set([15,175,65,255],(y*w+x)*4);}
    const old={text:'Lollipop',categories:['lollipop'],confidence:.31,isCombo:false};
    const box={minX:8,maxX:55,minY:8,maxY:55,inkPixels:48*48};
    const next=await recognizeColorScene(rgba,ink,w,h,box,old,async()=>{throw new Error('model failed')},()=>true,s=>s);
    expect(next).toEqual(old);
  });
  it('outlines solid shapes, leaves normal line art untouched and keeps hue masks distinct',()=>{
    const w=64,h=64,ink=new Uint8Array(w*h),rgba=new Uint8Array(w*h*4).fill(255);
    for(let y=8;y<32;y++)for(let x=8;x<32;x++){ink[y*w+x]=255;rgba.set([15,175,65,255],(y*w+x)*4);}
    for(let y=40;y<60;y++)for(let x=40;x<60;x++){ink[y*w+x]=255;rgba.set([15,65,175,255],(y*w+x)*4);}
    const outline=outlineDense(ink,w,h);
    expect(outline?.[16*w+16]).toBe(0);
    expect(outline?.[8*w+16]).toBe(255);
    expect(colorMasks(rgba,ink,w,h)).toHaveLength(2);
    const fine=new Uint8Array(w*h);for(let x=2;x<62;x++)fine[20*w+x]=255;
    expect(outlineDense(fine,w,h)).toBeNull();
  });
});
