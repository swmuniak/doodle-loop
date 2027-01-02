import {describe,it,expect} from 'vitest';
import sharp from 'sharp';
import {chooseClipGuess,shouldTryClip,clipPixelTensor,rankClipImage,recognizeWithClip} from '../../server/clipRecognition.js';
import type {SceneRecognitionResult} from '../../server/sceneRecognition.js';
const single:SceneRecognitionResult={categories:['blackberry'],text:'Blackberry',confidence:.9,isCombo:false};
describe('optional private local CLIP fallback',()=>{
  it('uses only sufficiently strong different eligible top evidence, never overwrites a genuine combo',()=>{
    expect(chooseClipGuess(single,[{label:'penguin',prob:.57},{label:'parrot',prob:.08}]).categories).toEqual(['penguin']);
    expect(chooseClipGuess(single,[{label:'house',prob:.17},{label:'lighthouse',prob:.15}])).toBe(single);
    expect(chooseClipGuess(single,[{label:'circle',prob:.8},{label:'cat',prob:.1}])).toBe(single);
    const combo={...single,categories:['dog','cat'],isCombo:true};
    expect(chooseClipGuess(combo,[{label:'penguin',prob:.9},{label:'parrot',prob:.06}])).toBe(combo);
  });
  it('gates on visible art features, not text or chain context',()=>{
    const w=64,h=64,ink=new Uint8Array(w*h),rgba=new Uint8Array(w*h*4).fill(255);
    for(let i=0;i<60;i++){ink[10*w+i]=255;rgba.set([20,30,40,255],(10*w+i)*4);}
    expect(shouldTryClip(rgba,ink,w,h,single)).toBe(false);
    for(let y=15;y<45;y++)for(let x=15;x<45;x++){ink[y*w+x]=255;rgba.set([21,160,70,255],(y*w+x)*4);}
    expect(shouldTryClip(rgba,ink,w,h,single)).toBe(true);
  });
  it('normalizes pixels to the CLIP RGB channel-first tensor',async()=>{
    const img=await sharp({create:{width:300,height:200,channels:3,background:'red'}}).png().toBuffer();
    const t=await clipPixelTensor(img);
    expect(t.dims).toEqual([1,3,224,224]);
    expect(t.data[0]).toBeCloseTo((1-.48145466)/.26862954);
    expect(t.data[224*224]).toBeCloseTo((0-.4578275)/.26130258);
    expect(t.data[2*224*224]).toBeCloseTo((0-.40821073)/.27577711);
  });
  it('ranks normalized image and text embeddings by scaled cosine',()=>{
    const img=new Float32Array(512);img[0]=2;
    const text=new Float32Array(1024);text[0]=1;text[513]=1;
    const ranks=rankClipImage(img,text,['cat','dog'],10);
    expect(ranks[0].label).toBe('cat');expect(ranks[0].prob).toBeGreaterThan(.99);
  });
  it('never changes a guess when the optional backend is disabled',async()=>{
    const was=process.env.DOODLE_CLIP_ENABLED;delete process.env.DOODLE_CLIP_ENABLED;
    try {expect(await recognizeWithClip(Buffer.alloc(0),[],single)).toBe(single);}
    finally{if(was!==undefined)process.env.DOODLE_CLIP_ENABLED=was;}
  });
});
