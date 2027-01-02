import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { generateBotDrawingForText } from '../server/quickdrawEngine.js';
const prompts=['Elephant in a hot air balloon','Elephant jumping on a trampoline','Squirrel playing saxophone','Fish with a snorkel','Campfire and a tent','Campfire inside a tent','Coffee and donut','Blue bicycle','Rabbit in a hot air balloon','Panda on a trampoline','Cat playing tuba','Shark wearing a snorkel','Penguin blowing trumpet','Tent and trampoline'];
await fs.promises.mkdir('artifacts/spatial-preview',{recursive:true});
const previews=[];
for(let i=0;i<prompts.length;i++){
 const r=await generateBotDrawingForText(prompts[i],()=>.8);
 const output=path.join('artifacts/spatial-preview',String(i).padStart(2,'0')+'.png');
 fs.writeFileSync(output,r.png);console.log(i,prompts[i],r.categories);
 const thumb=await sharp(r.png).resize(320,240).png().toBuffer();
 previews.push({input:thumb,left:(i%4)*320,top:Math.floor(i/4)*240});
}
await sharp({create:{width:1280,height:Math.ceil(prompts.length/4)*240,channels:3,background:'white'}}).composite(previews).png().toFile('artifacts/spatial-preview/contact.png');
