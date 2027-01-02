import sharp from 'sharp';
import {classifyDrawingBuffer,warmupQuickDrawEngine} from '../server/quickdrawEngine.js';
import {performance} from 'node:perf_hooks';
const cat='<path d="M-62 32Q-75-40-46-52L-37-104-3-65Q17-69 40-60L65-104 71-49Q94-28 70 22Q52 56-5 58Q-47 60-62 32Zm31-1L-93 9m58 30-58 20M38 23l57-15M38 35l56 16M-29-14l8 5m53-3 9-5M-9 8l17 0-8 9Z"/>';
const house='<path d="M-78 61V-7L-97-9 2-94 101-8H80v70H-78ZM-14 61V12H26V61M-58 9h30v27h-30ZM39 8h24v29H39Z"/>';
const moon='<path d="M26-92Q-60-104-80-18Q-91 62-9 85Q43 83 80 29Q-9 48-24-9Q-38-55 26-92Z"/>';
const board='<path d="M-105-3Q-66 19 2 13Q79 15 107-12Q92 30 70 34H-79Q-100 27-105-3ZM-60 41a13 13 0 1 1 26 0a13 13 0 1 1-26 0M39 43a13 13 0 1 1 26 0a13 13 0 1 1-26 0"/>';
const pizza='<path d="M-78-60Q7-98 80-61L3 92ZM-72-45Q8-77 73-45M-30-35a11 11 0 1 1 22 0 11 11 0 1 1-22 0M26-11a11 11 0 1 1 22 0 11 11 0 1 1-22 0M-7 28a11 11 0 1 1 22 0 11 11 0 1 1-22 0"/>';
const cup='<path d="M-68-49Q-10-68 54-45L47 54Q0 80-56 54ZM-65-43Q-5-28 53-43M55-20Q106-37 102 11Q99 43 49 33M-22-86q-13 16-2 30m35-34q12 17 1 29"/>';
const umbrella='<path d="M-97 2Q-80-100 2-96Q83-94 97 2Q68-28 33 4Q3-25-32 4Q-61-25-97 2ZM2-96V-113M2 0V63Q4 94 31 82Q43 77 43 65"/>';
const tent='<path d="M-106 65L-2-71 105 65ZM-2-71L40 65M-52 65L-15 12 12 65M-4-72l-4-20"/>';
const campfire='<path d="M-44 27Q-69-3-38-26Q-49 6-19-6Q-42-69 10-99Q-3-63 25-37Q46-26 38-4Q60-12 54-37Q94 14 53 43Q2 72-44 27ZM-67 61L52 88M-68 83L58 55M-63 70l109 26"/>';
const balloon='<path d="M-59-32Q-74-100 1-102Q74-109 68-43Q61-13 11 22L2 30Q-35 5-59-32ZM2 30v52m2 0-12 14 13 11"/>';
function obj(path:string,x:number,y:number,s=1,color='#17283a'){return '<g transform="translate('+x+' '+y+') scale('+s+')" fill="none" stroke="'+color+'" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round">'+path+'</g>';}
const cases=[
 {name:'cat single rough',labels:['cat'],art:obj(cat,500,390,2.7)},
 {name:'pizza single rough',labels:['pizza'],art:obj(pizza,530,400,2.7,'#891d12')},
 {name:'umbrella single',labels:['umbrella'],art:obj(umbrella,500,380,2.4)},
 {name:'moon over house',labels:['moon','house'],art:obj(moon,530,148,1.0)+obj(house,510,520,1.7)},
 {name:'cat and skateboard horizontal',labels:['cat','skateboard'],art:obj(cat,280,360,1.8)+obj(board,760,380,1.5)},
 {name:'cat above skateboard touching',labels:['cat','skateboard'],art:obj(cat,500,330,1.5)+obj(board,500,440,1.8)},
 {name:'pizza and cup',labels:['pizza','coffee cup'],art:obj(pizza,300,380,1.65)+obj(cup,735,400,1.65)},
 {name:'tent and campfire',labels:['tent','campfire'],art:obj(tent,300,470,1.5)+obj(campfire,740,470,1.35)},
 {name:'moon tent campfire L',labels:['moon','tent','campfire'],art:obj(moon,235,150,.85)+obj(tent,250,495,1.3)+obj(campfire,745,495,1.2)},
 // A plain balloon is not a Quick Draw label; leave it outside the closed vocabulary.
 {name:'moon balloon house triangle',labels:['moon','house'],art:obj(moon,200,150,.8)+obj(balloon,780,200,1.1)+obj(house,500,545,1.5)},
 {name:'blank negative',labels:[],art:''},
 {name:'scribble negative',labels:[],art:'<path d="M300 400l42-50-18 73 33-103 56 130-21-80" fill="none" stroke="#17283a" stroke-width="8"/>'}
];
const times:number[]=[];let exact=0,expectedCount=0,recalled=0,predictedCount=0,unrelated=0,negativeNonempty=0;
warmupQuickDrawEngine();
// Warm both versions with identical original fixture, excluding model loading from timing.
await classifyDrawingBuffer(await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="768"><rect width="1024" height="768" fill="white"/>'+cases[0].art+'</svg>')).png().toBuffer(),()=>.417);
for(const [i,c] of cases.entries()){
 const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="768"><rect width="1024" height="768" fill="white"/>'+c.art+'</svg>';
 const raster=sharp(Buffer.from(svg));const buf=await (i%2===0?raster.png():raster.webp({quality:76})).toBuffer();
 const t=performance.now();const result=await classifyDrawingBuffer(buf,()=>.417);const ms=performance.now()-t;times.push(ms);
 const got=[...new Set(result.categories)];const hits=got.filter(x=>c.labels.includes(x)).length;
 const match=got.length===c.labels.length&&hits===c.labels.length;exact+=Number(match);expectedCount+=c.labels.length;recalled+=hits;predictedCount+=got.length;unrelated+=got.length-hits;if(!c.labels.length&&got.length)negativeNonempty++;
 console.log(JSON.stringify({case:c.name,expected:c.labels,got,text:result.text,score:result.confidence,ms:Math.round(ms),match}));
}
times.sort((a,b)=>a-b);const percentile=(p:number)=>Math.round(times[Math.max(0,Math.ceil(times.length*p)-1)]);
console.log(JSON.stringify({summary:{n:cases.length,exact,recalled,expectedCount,predictedCount,unrelated,negativeNonempty,p50ms:percentile(.5),p95ms:percentile(.95)}}));
