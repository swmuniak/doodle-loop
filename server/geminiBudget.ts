import { createHash } from 'node:crypto';

export const MAX_GEMINI_REQUESTS_PER_DAY = 100;
export const MAX_GEMINI_REQUESTS_PER_ROUND = 24;
export interface GeminiReservation {
  day: string;
  roundKey: string;
  taskKey: string;
  dailyLimit: number;
  roundLimit: number;
}
interface DayState { used: number }
interface RoundState { tasks: string[] }
export function geminiReservation(roomId: string, roundId: string, step: number, seatId: string, env = process.env, date = new Date()): GeminiReservation {
  const digest = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  const limit = (raw: string|undefined, max:number) => raw === undefined ? max : /^\d+$/.test(raw) ? Math.min(max, Number(raw)) : 0;
  return {day: date.toISOString().slice(0,10), roundKey:digest(roomId,roundId), taskKey:digest(roomId,roundId,step,seatId),
    dailyLimit:limit(env.DOODLE_GEMINI_DAILY_LIMIT,MAX_GEMINI_REQUESTS_PER_DAY),
    roundLimit:limit(env.DOODLE_GEMINI_ROUND_LIMIT,MAX_GEMINI_REQUESTS_PER_ROUND)};
}
/** One pure decision used inside the durable Firestore transaction. All attempts
 * count, even errors/timeouts; repeated bot work never invokes the provider twice. */
export function reserveGeminiBudget(r:GeminiReservation, day:DayState|undefined, round:RoundState|undefined): {day:DayState;round:RoundState}|null {
  const used=day===undefined?0:day.used, tasks=round===undefined?[]:round.tasks;
  if (!Number.isSafeInteger(used)||used<0||!Array.isArray(tasks)||tasks.some(t=>typeof t!=='string')||
    !Number.isSafeInteger(r.dailyLimit)||!Number.isSafeInteger(r.roundLimit)||
    r.dailyLimit<1||r.roundLimit<1||r.dailyLimit>MAX_GEMINI_REQUESTS_PER_DAY||r.roundLimit>MAX_GEMINI_REQUESTS_PER_ROUND||
    used>=r.dailyLimit||tasks.length>=r.roundLimit||tasks.includes(r.taskKey))return null;
  return {day:{used:used+1},round:{tasks:[...tasks,r.taskKey]}};
}
