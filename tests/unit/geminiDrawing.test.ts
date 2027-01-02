import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { renderGeminiDrawing } from '../../server/geminiDrawing.js';
import { validateSubmittedImage } from '../../server/imageValidation.js';

import { mockDoodles } from '../fixtures/geminiDoodles.js';
const {penguin,wizard,octopus}=mockDoodles;

describe('safe model doodle rendering', () => {
  it.each([['penguin under umbrella', penguin], ['wizard tornado/house/road', wizard], ['octopus plays guitar', octopus]])('renders %s to nonblank 1024x768 PNG', async (_, marks) => {
    const img = await renderGeminiDrawing(JSON.stringify(marks));
    expect(img).not.toBeNull();
    const validation = validateSubmittedImage(img!, 'image/png');
    expect(validation).toEqual({ok:true,mime:'image/png',width:1024,height:768,isBlank:false});
    const {data,info} = await sharp(img!).raw().toBuffer({resolveWithObject:true});
    expect(data[0]).toBe(255); // top-left margin is white
    const uniqueColors = new Set<string>();
    for (let i=0;i<data.length;i+=info.channels*40) uniqueColors.add(data.subarray(i,i+3).toString('hex'));
    expect(uniqueColors.size).toBeGreaterThan(10);
  });
  it.each([
    '<svg><script>alert(1)</script></svg>',
    '[["r",3,3,94,69,"y","k",1],["e",40,30,10,10,"r","k",1]]',
    '[["e",40,30,10,10,"<svg","k",1]]',
    '[["text",10,10,"ANSWER"]]',
    '[["e",40,30,10,10,"__proto__","k",1]]',
    '[["e",40,30,10,10,"x","x",1]]',
    '[["e",40,30,10,10,"r","k",1e300]]',
    '[["e",99,74,5,5,"r","k",1]]',
    '[["r",5,5,200,3,"r","k",1]]',
    '[["l",[[0,0],[101,20]],"k",1]]',
    '[["p",[[0,0],[10,10]],"r","k",1]]',
    '[["v",[["M",20,20],["A",10,10]],"x","k",1]]',
    '[["v",[["M",20,20],["L",30,30,"<script>"]],"x","k",1]]',
    '[["v",[["L",20,20],["L",30,30]],"x","k",1]]',
    '[["e",40,30,10,10,"w","x",1]]',
    '[]',
    '{}',
    ' ```json\n[["e",40,30,10,10,"r","k",1]]\n```',
    '[["e",40,30,10,10,"r","k",1]]' + ' '.repeat(18_001),
    JSON.stringify(Array.from({length:65},()=>['e',40,30,10,10,'r','k',1])),
    JSON.stringify([['p',Array.from({length:241},()=>[10,10]),'r','k',1]]),
  ])('rejects malformed, dangerous, blank or excessive JSON: %s',async response=>{
    expect(await renderGeminiDrawing(response)).toBeNull();
  });
});
