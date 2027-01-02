/** Independent-from-bank human Quick Draw vectors, not proven absent from training. */
import fs from 'node:fs';
import gzip from 'node:zlib';
import { classifyDrawingBuffer, renderQuickDrawPngBuffer, warmupQuickDrawEngine, type QuickDrawDrawing } from '../server/quickdrawEngine.js';
import { FUN_QUICKDRAW_CATEGORIES } from '../shared/quickdrawCatalog.js';
import { performance } from 'node:perf_hooks';
import {createHash} from 'node:crypto';
const holdout=JSON.parse(gzip.gunzipSync(fs.readFileSync('tests/fixtures/quickdraw-holdout.json.gz')).toString('utf8')) as Record<string,{key_id:string,drawing:QuickDrawDrawing}[]>;
const bank=JSON.parse(gzip.gunzipSync(fs.readFileSync('assets/quickdraw/bank.json.gz')).toString('utf8')) as Record<string,QuickDrawDrawing[]>;
const score=(s:string)=>createHash('sha256').update('doodle-holdout-v1:'+s).digest('hex');
// Deterministic hash sample across eligible categories, not selected by classifier score.
const labels=[...FUN_QUICKDRAW_CATEGORIES].sort((a,b)=>score(a).localeCompare(score(b))).slice(0,64);
async function run(name:string, sample:{category:string,drawing:QuickDrawDrawing}[]){
 let correct=0,recall=0,wrong=0,unknown=0;const latencies:number[]=[];
 for(const {category,drawing} of sample){
   const png=renderQuickDrawPngBuffer([drawing],()=>.3),t=performance.now();
   const guess=await classifyDrawingBuffer(png,()=>.3);
   const ms=performance.now()-t;latencies.push(ms);
   correct+=Number(guess.categories.length===1&&guess.categories[0]===category);
   recall+=Number(guess.categories.includes(category));
   wrong+=Number(guess.categories.some(x=>x!==category));
   unknown+=Number(guess.categories.length===0);
   console.log(JSON.stringify({sample:name,category,predicted:guess.categories,score:guess.confidence,ms:Math.round(ms)}));
 }
 latencies.sort((a,b)=>a-b);
 console.log(JSON.stringify({sample:name,n:sample.length,correct,recall,wrong,unknown,p50ms:Math.round(latencies[Math.ceil(.5*latencies.length)-1]),p95ms:Math.round(latencies[Math.ceil(.95*latencies.length)-1])}));
}
warmupQuickDrawEngine();
await classifyDrawingBuffer(renderQuickDrawPngBuffer([holdout.cat[0].drawing],()=>0),()=>0);
const offset=process.env.DOODLE_HOLDOUT_OFFSET==='2'?2:0;
await run('bank-disjoint-holdout-'+offset,labels.flatMap(category=>holdout[category].slice(offset,offset+2).map(x=>({category,drawing:x.drawing}))));
if(process.env.DOODLE_HOLDOUT_ONLY!=='1')await run('new-bank-random-sample',labels.map(category=>({category,drawing:bank[category][4+parseInt(score(category).slice(0,4),16)%30]})));
