import {describe,it,expect} from 'vitest';
import {geminiReservation,reserveGeminiBudget} from '../../server/geminiBudget.js';
describe('Gemini hard request limits',()=>{
 it('counts attempts across rooms and refuses repeats and round overflow',()=>{
  const env={DOODLE_GEMINI_DAILY_LIMIT:'3',DOODLE_GEMINI_ROUND_LIMIT:'2'};
  const req=(r:string,s:number)=>geminiReservation(r,'round',s,'bot',env,new Date('2027-01-01T12:00:00Z'));
  const first=reserveGeminiBudget(req('A',1),undefined,undefined)!;
  expect(first.day.used).toBe(1);expect(reserveGeminiBudget(req('A',1),first.day,first.round)).toBeNull();
  const second=reserveGeminiBudget(req('A',2),first.day,first.round)!;
  expect(reserveGeminiBudget(req('A',3),second.day,second.round)).toBeNull();
  const third=reserveGeminiBudget(req('B',1),second.day,undefined)!;
  expect(reserveGeminiBudget(req('C',1),third.day,undefined)).toBeNull();
  expect(reserveGeminiBudget({...req('A',3),day:'2027-01-02'},undefined,second.round)).toBeNull();
 });
 it('does not expose input identities and caps config overrides',()=>{
  const r=geminiReservation('room','round',1,'bot',{DOODLE_GEMINI_DAILY_LIMIT:'999',DOODLE_GEMINI_ROUND_LIMIT:'999'});
  expect(r.dailyLimit).toBe(100);expect(r.roundLimit).toBe(24);
  expect(r.roundKey).toMatch(/^[a-f0-9]{64}$/);expect(r.taskKey).not.toBe(r.roundKey);
  expect(reserveGeminiBudget({...r,dailyLimit:0},undefined,undefined)).toBeNull();
 });
});
