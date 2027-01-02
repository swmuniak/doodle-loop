import sharp from 'sharp';
import {classifyDrawingBuffer,warmupQuickDrawEngine,getQuickDrawEngineHealth} from '../server/quickdrawEngine.js';
const cases=[
 ['filled tree',['tree'],'<rect x="115" y="100" width="24" height="70" fill="#874818"/><circle cx="128" cy="66" r="43" fill="#188740"/>'],
 ['filled umbrella',['umbrella'],'<path d="M50 100 Q128 -10 206 100 Q180 87 154 100Q128 87 102 100Q77 87 50 100Z" fill="#8c36bf"/><path d="M128 98v62q0 24 17 8" stroke="#555" stroke-width="7" fill="none"/>'],
 ['filled fish',['fish'],'<ellipse cx="122" cy="90" rx="64" ry="38" fill="#fd8a34"/><path d="M68 90L14 48V134Z" fill="#fd8a34"/><circle cx="154" cy="80" r="8" fill="#fff"/><circle cx="155" cy="80" r="4" fill="#111"/>'],
 ['filled pear',['pear'],'<path d="M109 58Q107 19 128 21Q151 20 151 58Q180 95 182 127Q182 160 128 166Q75 166 75 128Q76 97 109 58Z" fill="#93af20"/><path d="M128 26q0-19 16-23" stroke="#815030" stroke-width="6"/>'],
 ['fish and umbrella',['fish','umbrella'],'<ellipse cx="60" cy="126" rx="35" ry="21" fill="#e87631"/><path d="M33 126L5 103V149Z" fill="#e87631"/><circle cx="77" cy="120" r="4" fill="#111"/><path d="M103 69 Q174 -22 245 69 Q220 57 198 69Q174 57 150 69Q125 57 103 69Z" fill="#226acd"/><path d="M174 66v77q0 16 12 10" stroke="#226acd" stroke-width="6" fill="none"/>'],
 ['house and sun',['house','sun'],'<rect x="25" y="85" width="100" height="80" fill="#e94243"/><path d="M14 85L75 26L136 85Z" fill="#e94243"/><rect x="65" y="119" width="25" height="46" fill="white"/><rect x="35" y="98" width="20" height="20" fill="white"/><circle cx="204" cy="46" r="21" fill="#f5b620"/><path d="M204 10v12m0 48v12m-36-36h12m48 0h12m-60-23 9 9m30 30 9 9m0-49-9 9m-30 30-9 9" stroke="#f5b620" stroke-width="4"/>'],
 ['colored touching guitar',['guitar'],'<path d="M95 84Q45 51 35 95Q20 140 70 159Q114 177 125 127Q99 110 95 84Z" fill="#bc7735"/><path d="M76 117L195 18 208 31 96 132Z" fill="#bc7735"/><circle cx="80" cy="111" r="16" fill="#522711"/><path d="M71 130L201 23" stroke="white" stroke-width="3"/>'],
 ['filled penguin',['penguin'],'<ellipse cx="124" cy="102" rx="45" ry="69" fill="#172534"/><ellipse cx="122" cy="118" rx="30" ry="45" fill="white"/><circle cx="111" cy="66" r="7" fill="white"/><circle cx="138" cy="66" r="7" fill="white"/><path d="M111 79h26l-13 15Z" fill="#f3a325"/><path d="M90 156l24-9v18H84Zm68 0-24-9v18h30Z" fill="#f3a325"/>'],
] as const;
process.env.DOODLE_CLIP_ENABLED='1';warmupQuickDrawEngine();
for(let i=0;i<200&&!getQuickDrawEngineHealth().clipReady&&!getQuickDrawEngineHealth().clipUnavailable;i++)await new Promise(r=>setTimeout(r,100));
if(!getQuickDrawEngineHealth().clipReady)throw new Error('Optional CLIP did not initialize');
console.log('warm RSS MB',Math.round(process.memoryUsage().rss/1e6));
for(const [name,expected,art] of cases){
 const bytes=await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="768" viewBox="0 0 256 192"><rect width="256" height="192" fill="white"/>'+art+'</svg>')).png().toBuffer();
 process.env.DOODLE_CLIP_ENABLED='0'; const prior=await classifyDrawingBuffer(bytes,()=>.3);
 process.env.DOODLE_CLIP_ENABLED='1'; const t=Date.now(); const next=await classifyDrawingBuffer(bytes,()=>.3);
 console.log(JSON.stringify({name,expected,prior:prior.categories,priorConfidence:prior.confidence,next:next.categories,nextConfidence:next.confidence,ms:Date.now()-t,rssMB:Math.round(process.memoryUsage().rss/1e6)}));
}
