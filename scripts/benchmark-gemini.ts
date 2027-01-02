/** Explicit, capped provider comparison on SYNTHETIC fixtures only.
 * 3 models × 3 guess + 3 draw = at most 18 billable requests. No retries.
 * Credentials are resolved with ADC or piped from gcloud; never printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { GEMINI_MODELS,createGeminiTransport,type GeminiUsage,type GeminiDiagnostic } from '../server/geminiTransport.js';
import { GEMINI_DRAW_SYSTEM,renderGeminiDrawing } from '../server/geminiDrawing.js';
import { GEMINI_GUESS_SYSTEM } from '../server/geminiBots.js';
import { mockDoodles } from '../tests/fixtures/geminiDoodles.js';

if (!process.argv.includes('--run')) {
  console.error('Not run. Explicit --run is required for up to 18 billable requests.');
  process.exit(1);
}
const piped=process.argv.includes('--token-stdin') ? fs.readFileSync(0,'utf8').trim() : undefined;
if(process.argv.includes('--token-stdin') && !piped){console.error('No access token received on stdin.');process.exit(1);}
const fixtures=[
  {id:'penguin',clue:'Penguin holding an umbrella',marks:mockDoodles.penguin},
  {id:'wizard',clue:'Wizard of Oz',marks:mockDoodles.wizard},
  {id:'octopus',clue:'Octopus playing guitar',marks:mockDoodles.octopus}
];
const out=path.resolve('artifacts','gemini-benchmark');
fs.mkdirSync(out,{recursive:true});
const rows:unknown[]=[];
for(const model of GEMINI_MODELS){
  let usage:GeminiUsage|undefined;
  let diagnostic:GeminiDiagnostic|undefined;
  const transport=createGeminiTransport({project:'pit-crew-vibemas-2026',model},{
    ...(piped?{getAccessToken:async()=>piped}:{}),onUsage:u=>{usage=u},onDiagnostic:d=>{diagnostic=d}
  });
  const prices=model==='gemini-3.5-flash-lite'?[.30,2.50]:[1.50,7.50];
  for(const fixture of fixtures){
    const synthetic=await renderGeminiDrawing(JSON.stringify(fixture.marks));
    if(!synthetic)throw Error('Synthetic fixture invalid');
    fs.writeFileSync(path.join(out,fixture.id+'-source.png'),synthetic);
    const input=await sharp(synthetic).resize(512,384).png().toBuffer();
    for(const kind of ['guess','draw'] as const){
      usage=undefined;diagnostic=undefined;const start=Date.now();
      const answer=await transport.generate(kind==='guess'?GEMINI_GUESS_SYSTEM:GEMINI_DRAW_SYSTEM,
        kind==='guess'?[{inlineData:{mimeType:'image/png',data:input.toString('base64')}}]:[{text:fixture.clue}],kind);
      const ms=Date.now()-start;
      const png=kind==='draw'&&answer?await renderGeminiDrawing(answer):null;
      const fname=png?fixture.id+'-'+model+'.png':null;
      if(png&&fname)fs.writeFileSync(path.join(out,fname),png);
      const u=usage as GeminiUsage|undefined;
      const cost=u?(u.inputTokens*prices[0]+(u.outputTokens+u.thinkingTokens)*prices[1])/1e6:null;
      const row={model,fixture:fixture.id,kind,expected:fixture.clue,ok:kind==='guess'?!!answer:!!png,
        guess:kind==='guess'?answer:undefined,drawing:fname,ms,usage:u??null,estimatedStandardUsd:cost, diagnostic: diagnostic??null, renderDiagnostic:kind==='draw'&&answer?(png?'ok':'renderer_rejected'):null};
      rows.push(row);console.log(JSON.stringify(row));
    }
  }
}
fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(rows,null,2));
console.log('Complete. Compare guesses and PNGs in artifacts/gemini-benchmark. Missing usage means unknown cost, not zero.');
