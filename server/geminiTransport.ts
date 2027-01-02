/** One bounded, stateless Vertex AI call. No provider/auth activity when disabled. */
import { GoogleAuth } from 'google-auth-library';

export const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen'] as const;
export type GeminiModel = typeof GEMINI_MODELS[number];
export type GeminiKind = 'guess' | 'draw';
export type GeminiPart = { text: string } | { inlineData: { mimeType: string; data: string } };
export interface GeminiConfig { project: string; model: GeminiModel }
export interface GeminiTransport {
  generate(system: string, parts: GeminiPart[], kind: GeminiKind): Promise<string | null>;
}
export interface GeminiUsage { inputTokens: number; outputTokens: number; thinkingTokens: number }
export type GeminiDiagnostic =
  | { code: 'http_error'; status: number }
  | { code: 'finish_reason'; reason: 'MAX_TOKENS'|'SAFETY'|'RECITATION'|'OTHER' }
  | { code: 'ok'|'invalid_input'|'auth_error'|'request_error'|'deadline'|'response_too_large_or_empty'|'invalid_json'|'blocked'|'invalid_response' };
export interface GeminiTransportDeps {
  /** Fixed reason codes and HTTP status only; no payloads, provider message text or secrets. */
  onDiagnostic?: (diagnostic: GeminiDiagnostic) => void;
  /** Optional benchmark telemetry; never receives prompts, credentials or generated text. */
  onUsage?: (usage: GeminiUsage) => void;
  fetch?: typeof fetch;
  getAccessToken?: () => Promise<string | null | undefined>;
  /** Injectable shorter timeout for tests; cannot exceed the production deadline. */
  timeoutMs?: number;
}
const PROJECT = 'pit-crew-vibemas-2026';
const GUESS_DEADLINE_MS = 7_000;
const DRAW_DEADLINE_MS = 18_000;
const MAX_INLINE_BASE64 = 2_000_000;
const MAX_RESPONSE_BYTES = 64_000;
const isModel = (value: string): value is GeminiModel => (GEMINI_MODELS as readonly string[]).includes(value);

/** Explicit enablement. Invalid configured model/project fails closed. */
export function getGeminiConfig(env: NodeJS.ProcessEnv = process.env, kind: GeminiKind = 'guess'): GeminiConfig | null {
  // Explicit master off overrides both features; legacy on enables guessing only.
  if (env.DOODLE_GEMINI_ENABLED !== undefined && env.DOODLE_GEMINI_ENABLED !== '1') return null;
  const enabled = kind === 'guess' ? (env.DOODLE_GEMINI_GUESS_ENABLED ?? env.DOODLE_GEMINI_ENABLED) : env.DOODLE_GEMINI_DRAW_ENABLED;
  if (enabled !== '1') return null;
  const model = (kind === 'guess' ? env.DOODLE_GEMINI_GUESS_MODEL : env.DOODLE_GEMINI_DRAW_MODEL) ?? env.DOODLE_GEMINI_MODEL ?? GEMINI_MODELS[0];
  const project = env.DOODLE_GEMINI_PROJECT ?? PROJECT;
  return project === PROJECT && isModel(model) ? { project, model } : null;
}

function safeParts(parts: GeminiPart[], kind: GeminiKind): GeminiPart[] | null {
  if (!Array.isArray(parts) || parts.length === 0 || parts.length > 2) return null;
  const clean: GeminiPart[] = [];
  let texts = 0, images = 0;
  for (const p of parts) {
    if (!p || typeof p !== 'object') return null;
    if ('text' in p) {
      if ('inlineData' in p || typeof p.text !== 'string' || !p.text.trim() || p.text.length > 512 || ++texts > 1) return null;
      clean.push({ text: p.text });
    } else if ('inlineData' in p) {
      const d = p.inlineData;
      if (!d || !['image/png', 'image/jpeg', 'image/webp'].includes(d.mimeType) || typeof d.data !== 'string' ||
        d.data.length < 4 || d.data.length > MAX_INLINE_BASE64 || d.data.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]*={0,2}$/.test(d.data) || ++images > 1) return null;
      clean.push({ inlineData: { mimeType: d.mimeType, data: d.data } });
    } else return null;
  }
  return (kind === 'guess' ? images === 1 : texts === 1 && images === 0) ? clean : null;
}

/** Only complete, unblocked text completions are usable. Never show thought parts. */
function extractText(value: unknown, kind: GeminiKind): string | null {
  if (!value || typeof value !== 'object') return null;
  const root = value as { promptFeedback?: { blockReason?: unknown }; candidates?: unknown[] };
  if (root.promptFeedback?.blockReason || !Array.isArray(root.candidates) || root.candidates.length !== 1) return null;
  const candidate = root.candidates[0] as { finishReason?: unknown; content?: { parts?: unknown[] }; safetyRatings?: { blocked?: boolean }[] } | null;
  if (!candidate || candidate.finishReason !== 'STOP' || candidate.safetyRatings?.some(r => r.blocked) || !Array.isArray(candidate.content?.parts)) return null;
  const visible: string[] = [];
  for (const part of candidate.content.parts) {
    if (!part || typeof part !== 'object') return null;
    const p = part as { text?: unknown; thought?: unknown };
    if (p.thought === true) continue;
    if (typeof p.text !== 'string') return null;
    visible.push(p.text);
  }
  const result = visible.join('').trim();
  if (!result || result.length > (kind === 'guess' ? 512 : 24_000)) return null;
  return result;
}

/** Omitted counters are unknown, except when an explicit total proves zero thoughts. */
function extractUsage(value: unknown): GeminiUsage | null {
  if (!value || typeof value !== 'object') return null;
  const metadata = (value as { usageMetadata?: unknown }).usageMetadata;
  if (!metadata || typeof metadata !== 'object') return null;
  const m = metadata as Record<string, unknown>;
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (!count(m.promptTokenCount) || !count(m.candidatesTokenCount)) return null;
  const inputTokens = m.promptTokenCount, outputTokens = m.candidatesTokenCount;
  // Protobuf JSON may omit an unset zero-valued thoughts count; require
  // an explicit matching total rather than assuming an omitted count is zero.
  const thinkingTokens = m.thoughtsTokenCount === undefined && count(m.totalTokenCount) &&
    m.totalTokenCount === inputTokens + outputTokens ? 0 : m.thoughtsTokenCount;
  if (!count(thinkingTokens)) return null;
  return { inputTokens, outputTokens, thinkingTokens };
}

async function readBoundedBody(response: Response, signal: AbortSignal): Promise<string | null> {
  const contentLength = response.headers.get('content-length');
  if (contentLength !== null && Number(contentLength) > MAX_RESPONSE_BYTES) {
    void response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0, complete = false;
  try {
    while (!signal.aborted) {
      const result = await reader.read();
      if (result.done) {
        complete = true;
        return Buffer.concat(chunks, size).toString('utf8');
      }
      size += result.value.byteLength;
      if (size > MAX_RESPONSE_BYTES || signal.aborted) return null;
      chunks.push(result.value);
    }
    return null;
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
    else reader.releaseLock();
  }
}

export function createGeminiTransport(config: GeminiConfig, deps: GeminiTransportDeps = {}): GeminiTransport {
  // Lazily resolve ADC only when a validated call is initiated. One normal
  // process can reuse the auth client's cached access token.
  let auth: GoogleAuth | undefined;
  const getAccessToken = deps.getAccessToken ?? (() => {
    auth ??= new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
    return auth.getAccessToken();
  });
  const fetcher = deps.fetch ?? globalThis.fetch;
  const emit = (diagnostic: GeminiDiagnostic) => { try { deps.onDiagnostic?.(diagnostic); } catch {} };
  return {
    async generate(system, input, kind) {
      if (config.project !== PROJECT || !isModel(config.model) || !['guess', 'draw'].includes(kind) ||
        typeof system !== 'string' || !system.trim() || system.length > 12_000) { emit({code:'invalid_input'}); return null; }
      const parts = safeParts(input, kind);
      if (!parts) { emit({code:'invalid_input'}); return null; }
      const controller = new AbortController();
      const deadlineMs = kind === 'draw' ? DRAW_DEADLINE_MS : GUESS_DEADLINE_MS;
      const duration = Math.min(deadlineMs, Math.max(1, Number.isFinite(deps.timeoutMs) ? deps.timeoutMs! : deadlineMs));
      let timer: ReturnType<typeof setTimeout> | undefined;
      let diagnostic: GeminiDiagnostic = {code:'auth_error'};
      try {
        const deadline = new Promise<null>(resolve => {
          timer = setTimeout(() => { diagnostic = {code:'deadline'}; controller.abort(); resolve(null); }, duration);
        });
        const operation = (async () => {
          const token = await getAccessToken();
          // An auth call that outlived the deadline may never start inference.
          if (controller.signal.aborted || typeof token !== 'string' || !token.trim()) return null;
          diagnostic = {code:'request_error'};
          const url = `https://aiplatform.googleapis.com/v1/projects/${PROJECT}/locations/global/publishers/google/models/${config.model}:generateContent`;
          const response = await fetcher(url, {
            method: 'POST',
            redirect: 'error',
            signal: controller.signal,
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: system }] },
              contents: [{ role: 'user', parts }],
              generationConfig: {
                candidateCount: 1,
                maxOutputTokens: kind === 'guess' ? (config.model === 'gemini-3.5-flash-lite' ? 48 : 256) : 1800,
                thinkingConfig: {
                  thinkingLevel: kind === 'guess' && config.model !== 'gemini-4-hydrogen' ? 'MINIMAL' : 'LOW',
                  includeThoughts: false,
                },
                ...(kind === 'draw' ? { responseMimeType: 'application/json' } : {}),
              },
            }),
          });
          if (controller.signal.aborted) return null;
          const body = await readBoundedBody(response, controller.signal);
          if (controller.signal.aborted) return null;
          if (body === null) { diagnostic = response.ok ? {code:'response_too_large_or_empty'} : {code:'http_error',status:response.status}; return null; }
          diagnostic = response.ok ? {code:'invalid_json'} : {code:'http_error',status:response.status};
          const parsed: unknown = JSON.parse(body);
          const usage = deps.onUsage && extractUsage(parsed);
          if (usage) {
            // A benchmark collector failure must not affect normal generation.
            try { deps.onUsage?.(usage); } catch {}
          }
          if (!response.ok) return null;
          diagnostic = {code:'invalid_response'};
          const result = extractText(parsed, kind);
          if (result) { diagnostic = {code:'ok'}; return result; }
          const root = parsed as {promptFeedback?:{blockReason?:unknown}; candidates?:Array<{finishReason?:unknown;safetyRatings?:Array<{blocked?:boolean}>}>}|null;
          const candidate = Array.isArray(root?.candidates) ? root?.candidates[0] : null;
          if (root?.promptFeedback?.blockReason || candidate?.safetyRatings?.some(r=>r.blocked)) diagnostic = {code:'blocked'};
          else if (candidate?.finishReason && candidate.finishReason !== 'STOP') {
            const r = candidate.finishReason;
            diagnostic = {code:'finish_reason',reason:r === 'MAX_TOKENS'||r === 'SAFETY'||r === 'RECITATION'?r:'OTHER'};
          } else diagnostic = {code:'invalid_response'};
          return null;
        })().catch(() => null);
        const result = await Promise.race([operation, deadline]);
        emit(diagnostic);
        return result;
      } finally {
        if (timer) clearTimeout(timer);
        controller.abort();
      }
    },
  };
}
