import fs from 'node:fs';
import zlib from 'node:zlib';
import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {classifyDrawingBuffer,renderQuickDrawPngBuffer,warmupQuickDrawEngine,getQuickDrawEngineHealth,type QuickDrawDrawing} from '../server/quickdrawEngine.js';
import {FUN_QUICKDRAW_CATEGORIES} from '../shared/quickdrawCatalog.js';
const holdout=JSON.parse(zlib.gunzipSync(fs.readFileSync('tests/fixtures/quickdraw-holdout.json.gz')).toString('utf8')) as Record<string,{drawing:QuickDrawDrawing}[]>;
const score=(s:string)=>createHash('sha256').update('doodle-holdout-v1:'+s).digest('hex');
const labels=[...FUN_QUICKDRAW_CATEGORIES].sort((a,b)=>score(a).localeCompare(score(b))).slice(0,64);
process.env.DOODLE_CLIP_ENABLED='1';warmupQuickDrawEngine();
for(let i=0;i<300&&!getQuickDrawEngineHealth().clipReady&&!getQuickDrawEngineHealth().clipUnavailable;i++)await new Promise(r=>setTimeout(r,100));
if(!getQuickDrawEngineHealth().clipReady)throw new Error('Optional CLIP did not initialize');
const totals=[{exact:0,recall:0,wrong:0,unknown:0,ms:[] as number[]},{exact:0,recall:0,wrong:0,unknown:0,ms:[] as number[]}];
let changed=0,n=0,improved=0,degraded=0;
for(const category of labels)for(const {drawing} of holdout[category].slice(2,4)){
 const png=renderQuickDrawPngBuffer([drawing],()=>.3); const answers=[];
 for(let mode=0;mode<2;mode++){
   process.env.DOODLE_CLIP_ENABLED=mode?'1':'0';
   const t=performance.now(),guess=await classifyDrawingBuffer(png,()=>.3);const stats=totals[mode];stats.ms.push(performance.now()-t);
   stats.exact+=Number(guess.categories.length===1&&guess.categories[0]===category);
   stats.recall+=Number(guess.categories.includes(category));stats.wrong+=Number(guess.categories.some(x=>x!==category));stats.unknown+=Number(!guess.categories.length);
   answers.push(guess);
 }
 const [a,b]=answers;n++;
 if(JSON.stringify(a.categories)!==JSON.stringify(b.categories)){
   changed++;improved+=Number(!a.categories.includes(category)&&b.categories.includes(category));degraded+=Number(a.categories.includes(category)&&!b.categories.includes(category));
   console.log(JSON.stringify({category,prior:a.categories,priorConfidence:a.confidence,hybrid:b.categories,hybridConfidence:b.confidence}));
 }
 if(n%16===0)console.log('Progress',n,'of 128');
}
console.log(JSON.stringify({n,changed,improved,degraded,totals:totals.map(({ms,...stats})=>({...stats,p50ms:Math.round(ms.sort((a,b)=>a-b)[Math.ceil(ms.length*.5)-1]),p95ms:Math.round(ms[Math.ceil(ms.length*.95)-1])})),rssMB:Math.round(process.memoryUsage().rss/1e6)}));
