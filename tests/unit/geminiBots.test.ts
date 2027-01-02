import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { GeminiBots } from '../../server/geminiBots.js';
import type { GeminiTransport, GeminiPart } from '../../server/geminiTransport.js';
import { validateSubmittedImage } from '../../server/imageValidation.js';

const task={roomId:'secret-room',roundId:'secret-round',step:3,seatId:'secret-seat'};
const mark=JSON.stringify([['e',50,37,15,20,'p','k',1]]);
describe('bounded private Gemini bot work',()=>{
  it('never reserves budget or contacts Gemini for disabled drawing',async()=>{
    const generate=vi.fn<GeminiTransport['generate']>(async()=> 'Penguin');
    const reserveGeminiCall=vi.fn(async()=>true);
    const engine=new GeminiBots({reserveGeminiCall},{generate},null);
    expect(engine.guessingEnabled).toBe(true);expect(engine.drawingEnabled).toBe(false);
    expect(await engine.draw(task,'cat')).toBeNull();
    expect(reserveGeminiCall).not.toHaveBeenCalled();expect(generate).not.toHaveBeenCalled();
  });
  it('passes only current clue or sanitized PNG and validates rendered assets',async()=>{
    const generate=vi.fn<GeminiTransport['generate']>(async (_system,_parts,kind)=>kind==='draw'?mark:'Penguin holding umbrella');
    const reserveGeminiCall=vi.fn(async()=>true);
    const engine=new GeminiBots({reserveGeminiCall},{generate});
    const png=await engine.draw(task,'A penguin and umbrella');
    expect(png&&validateSubmittedImage(png,'image/png').ok).toBe(true);
    expect(generate.mock.calls[0][1]).toEqual([{text:'A penguin and umbrella'}]);
    const guess=await engine.guess({...task,step:4},png!);
    expect(guess).toBe('Penguin holding umbrella');
    const parts=generate.mock.calls[1][1] as GeminiPart[];
    expect(parts.length).toBe(1);expect('inlineData' in parts[0]).toBe(true);
    if('inlineData' in parts[0]){
      const meta=await sharp(Buffer.from(parts[0].inlineData.data,'base64')).metadata();
      expect(meta.width).toBe(512);expect(meta.height).toBe(384);
    }
    expect(JSON.stringify(generate.mock.calls)).not.toContain('secret-room');
    expect(JSON.stringify(generate.mock.calls)).not.toContain('secret-seat');
    expect(reserveGeminiCall).toHaveBeenCalledTimes(2);
  });
  it('fails closed without durable reservation, blank, malformed, and provider rejection',async()=>{
    const generate=vi.fn<GeminiTransport['generate']>(async()=>'<svg/>');
    const white=await sharp({create:{width:1024,height:768,channels:3,background:'white'}}).png().toBuffer();
    expect(await new GeminiBots({}, {generate}).draw(task,'cat')).toBeNull();
    expect(await new GeminiBots({reserveGeminiCall:async()=>false},{generate}).draw(task,'cat')).toBeNull();
    const engine=new GeminiBots({reserveGeminiCall:async()=>true},{generate});
    expect(await engine.guess(task,white)).toBeNull();
    expect(generate).not.toHaveBeenCalled();
    expect(await engine.draw(task,'cat')).toBeNull();
    expect(generate).toHaveBeenCalledTimes(1);
    const broken=new GeminiBots({reserveGeminiCall:async()=>true},{generate:async()=>{throw Error('timeout')}});
    expect(await broken.draw(task,'cat')).toBeNull();
  });
  it('limits simultaneous paid work to four and never queues the rest',async()=>{
    let release!:()=>void;
    const gate=new Promise<void>(r=>release=r);
    const generate=vi.fn<GeminiTransport['generate']>(async()=>{await gate;return mark});
    const engine=new GeminiBots({reserveGeminiCall:async()=>true},{generate});
    const first=Array.from({length:4},(_,i)=>engine.draw({...task,seatId:String(i)},'cat'));
    expect(await engine.draw({...task,seatId:'extra'},'dog')).toBeNull();
    release();await Promise.all(first);expect(generate).toHaveBeenCalledTimes(4);
  });
});
