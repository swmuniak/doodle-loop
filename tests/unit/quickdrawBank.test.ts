import fs from 'node:fs';
import zlib from 'node:zlib';
import {createHash} from 'node:crypto';
import {describe,it,expect} from 'vitest';
const sha=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
describe('offline Quick Draw provenance and bank integrity',()=>{
 it('preserves all 345 labels, adds 30 unique examples per category and separates held-out source IDs',()=>{
   const bankBytes=fs.readFileSync('assets/quickdraw/bank.json.gz');
   const holdBytes=fs.readFileSync('tests/fixtures/quickdraw-holdout.json.gz');
   const bank=JSON.parse(zlib.gunzipSync(bankBytes).toString());
   const hold=JSON.parse(zlib.gunzipSync(holdBytes).toString());
   const m=JSON.parse(zlib.gunzipSync(fs.readFileSync('assets/quickdraw/bank-provenance.json.gz')).toString());
   const labels=JSON.parse(fs.readFileSync('assets/quickdraw/labels.json','utf8')) as string[];
   expect(labels).toHaveLength(345);expect(Object.keys(bank)).toEqual(labels);
   expect(sha(bankBytes)).toBe(m.bank_sha256);expect(sha(holdBytes)).toBe(m.holdout_sha256);
   expect(m.license).toBe('https://creativecommons.org/licenses/by/4.0/');
   expect(m.new_count).toBe(10350);expect(m.total).toBe(11730);
   const ids=new Set<string>();
   for(const label of labels){
     const drawings=bank[label] as unknown[], manifest=m.categories[label], test=hold[label];
     expect(drawings.length).toBe(manifest.legacy_count+30);
     const hashed=drawings.map(d=>sha(JSON.stringify(d)));
     expect(new Set(hashed).size).toBe(drawings.length);
     expect(manifest.selected.map((d:{drawing_sha256:string})=>d.drawing_sha256)).toEqual(hashed.slice(manifest.legacy_count));
     expect(test).toHaveLength(4);
     for(const x of [...manifest.selected,...test]){
       expect(ids.has(x.key_id)).toBe(false);ids.add(x.key_id);
     }
     for(const x of test){expect(sha(JSON.stringify(x.drawing))).toBe(x.drawing_sha256);expect(hashed.includes(x.drawing_sha256)).toBe(false);}
   }
   expect(ids.size).toBe(11730);
 });
});
