import type {QuickDrawDrawing} from './quickdrawEngine.js';
const stroke=(points:number[][]):[number[],number[]]=>[points.map(p=>p[0]),points.map(p=>p[1])];
// Original line-art silhouettes with intact visual details. These are not
// classifier-selected examples, and the answer text is never rendered.
const duck:QuickDrawDrawing=[
 stroke([[32,79],[58,76],[75,70],[80,48],[92,30],[116,24],[139,30],[152,50],[151,68],[183,102],[217,91],[236,66],[231,117],[218,155],[191,181],[159,195],[120,198],[84,184],[65,160],[59,139],[27,132],[14,113],[18,95],[32,79]]),
 stroke([[33,79],[5,83],[16,105],[60,112]]),
 stroke([[109,57],[113,54],[118,57],[116,63],[111,63],[109,57]]),
 stroke([[116,126],[137,109],[170,115],[195,110],[176,147],[140,164],[117,152],[116,126]])
];
const question:QuickDrawDrawing=[
 stroke([[58,59],[62,34],[83,16],[118,10],[151,23],[170,49],[167,81],[149,103],[123,125],[116,151]]),
 stroke([[115,197],[117,198],[119,198]])
];
export function iconForCategory(category:string):QuickDrawDrawing | undefined {
  return category==='duck'?duck:undefined;
}
export function unknownPromptIcon():QuickDrawDrawing { return question; }
