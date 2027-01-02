import fs from 'node:fs';
import sharp from 'sharp';
import { generateBotDrawingSyncFromBank, renderQuickDrawPngBuffer,pickBundledQuickDrawSketch } from '../server/quickdrawEngine.js';
import { iconForCategory } from '../server/botIcons.js';
import { planSceneComposition } from '../server/sceneComposition.js';
import { matchQuickDrawCategories } from '../shared/quickdrawCatalog.js';
const prompts=['Elephant in a hot air balloon','Elephant jumping on a trampoline','Squirrel playing saxophone','Fish with a snorkel','Campfire and a tent','Campfire inside a tent'];
const width=850,rowH=326,headerH=68;
const height=headerH+rowH*prompts.length;
const overlay=[];
let txt='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'"><rect width="100%" height="100%" fill="#F5F7FA"/><g fill="#17283A" font-family="sans-serif"><text x="425" y="25" text-anchor="middle" font-size="21" font-weight="bold">Local drawing bots — synthetic comparison</text><text x="212" y="54" text-anchor="middle" font-size="17">Prior renderer</text><text x="638" y="54" text-anchor="middle" font-size="17">Layered compositor</text>';
for(let i=0;i<prompts.length;i++){
 const p=prompts[i],cats=matchQuickDrawCategories(p);
 const old=renderQuickDrawPngBuffer(cats.map(c=>iconForCategory(c)??pickBundledQuickDrawSketch(c,()=>.8)),()=>.8,planSceneComposition(p,cats));
 const now=generateBotDrawingSyncFromBank(p,()=>.8).png;
 const y=headerH+i*rowH;
 txt += '<text x="425" y="'+(y+22)+'" text-anchor="middle" font-size="16" font-weight="bold">'+p+'</text>';
 for(const [j,buf] of [old,now].entries()){
  const input=await sharp(buf).resize(392,294).png().toBuffer();overlay.push({input,left:16+j*426,top:y+29});
 }
}
txt+='</g></svg>';
fs.mkdirSync('artifacts/spatial-preview',{recursive:true});
await sharp(Buffer.from(txt)).composite(overlay).png().toFile('artifacts/spatial-preview/Doodle-Loop-local-art-before-after.png');
