import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import { TEMPOS } from '../../shared/constants.js';
import { createAppServer } from '../../server/app.js';
import { MemoryStore } from '../../server/persistence/memoryStore.js';

async function run() {
  TEMPOS.standard.drawMs = 5000;
  const store = new MemoryStore();
  const app = createAppServer({store, rateLimitScale: 100});
  await new Promise<void>(resolve => app.server.listen(0,'127.0.0.1',resolve));
  const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH ?? '/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}).catch(async err => { await app.close(); throw err; });
  async function post(path: string, data?: unknown, token?: string) {
    const response = await fetch(base + path,{method:'POST',headers:{'Content-Type':'application/json',...(token ? {Authorization:`Bearer ${token}`} : {})},body:data === undefined ? undefined : JSON.stringify(data)});
    const json = await response.json();
    assert.ok(response.ok, JSON.stringify(json));
    return json;
  }
  try {
    const room = await post('/api/rooms');
    const players: Array<{ seatId: string; seatToken: string }> = [];
    for (const nickname of ['One','Two','Three']) players.push(await post(`/api/rooms/${room.code}/join`,{nickname,avatarId:'crayon'}));
    const act = (token:string, action:Record<string,unknown>) => post(`/api/rooms/${room.roomId}/actions`,action,token);
    const started = await act(room.hostControlToken,{type:'start'});
    const roundId = started.snapshot.public.roundId;
    const ctx = await browser.newContext({viewport:{width:390,height:844}});
    const page = await ctx.newPage();
    await page.goto(`${base}/play/${room.code}#rejoin=${players[0].seatToken}`);
    await page.getByText('Choose your secret phrase').waitFor({state:'visible'});
    for (const p of players) await act(p.seatToken,{type:'submitPrompt',roundId,step:0,customText:'Cake'});
    await act(room.hostControlToken,{type:'finishStep'});
    const canvas = page.locator('canvas.studio-canvas');
    await canvas.waitFor({state:'visible'});
    const b = (await canvas.boundingBox())!;
    const {x,y,width:w,height:h}=b;
    await page.mouse.move(x+w*.2,y+h*.2);
    await page.mouse.down();
    await page.mouse.move(x+w*.6,y+h*.2,{steps:8});
    await page.mouse.up();
    await page.waitForTimeout(1100); // first draft reached server
    await page.mouse.move(x+w*.2,y+h*.65);
    await page.mouse.down();
    await page.mouse.move(x+w*.6,y+h*.65,{steps:8});
    // Keep the second stroke held through deadline. Export must include it.
    let entry;
    for(let i=0;i<30;i++) {
      const current=await store.getRoom(room.roomId);
      entry=current?.chains.flatMap(c=>c.entries).find(e=>e.step===1 && e.authorSeatId===players[0].seatId);
      if(entry?.assetId) break;
      await page.waitForTimeout(250);
    }
    assert.ok(entry?.assetId,'Phone did not submit final drawing');
    const asset=await store.getAsset(room.roomId,entry.assetId);
    assert.ok(asset);
    const {data,info}=await sharp(asset.bytes).removeAlpha().raw().toBuffer({resolveWithObject:true});
    for(const row of [.2,.65]) {
      let dark=0;
      for(let yy=Math.round(info.height*row)-10;yy<=Math.round(info.height*row)+10;yy++) {
        for(let xx=Math.round(info.width*.22);xx<Math.round(info.width*.58);xx++) {
          const offset=(yy*info.width+xx)*info.channels;
          if(data[offset]<120 && data[offset+1]<120 && data[offset+2]<120) dark++;
        }
      }
      assert.ok(dark>100,`Missing stroke around y=${row}; dark pixels=${dark}`);
    }
    console.log('PASS: original draft plus final still-held stroke both present in stored timeout submission');
  } finally {
    await browser.close();
    await app.close();
  }
}
void run().catch(err=>{console.error(err);process.exitCode=1});
