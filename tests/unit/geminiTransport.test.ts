import { describe, expect, it, vi } from 'vitest';
import { createGeminiTransport, getGeminiConfig, GEMINI_MODELS, type GeminiConfig, type GeminiPart } from '../../server/geminiTransport';

const project = 'pit-crew-vibemas-2026';
const image: GeminiPart = { inlineData: { mimeType: 'image/png', data: 'YWJj' } };
const config: GeminiConfig = { project, model: 'gemini-3.5-flash-lite' };
const output = (text = 'Penguin with umbrella') => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'private thought' }, { text }] } }] });
const makeResponse = (obj: unknown, code = 200) => new Response(JSON.stringify(obj), { status: code });
function fixture(value: unknown = output(), code = 200) {
  const mock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => makeResponse(value, code));
  const auth = vi.fn(async () => 'test-token-not-a-secret');
  return { mock, auth, transport: createGeminiTransport(config, { fetch: mock, getAccessToken: auth }) };
}

describe('bounded Vertex Gemini transport', () => {
  it('fails closed unless explicitly enabled and model/project allowed', () => {
    expect(getGeminiConfig({})).toBeNull();
    expect(getGeminiConfig({ DOODLE_GEMINI_ENABLED: 'true' })).toBeNull();
    expect(getGeminiConfig({ DOODLE_GEMINI_ENABLED: '1' })).toEqual(config);
    for (const model of GEMINI_MODELS) expect(getGeminiConfig({ DOODLE_GEMINI_ENABLED: '1', DOODLE_GEMINI_MODEL: model })).toEqual({ project, model });
    expect(getGeminiConfig({ DOODLE_GEMINI_ENABLED: '1', DOODLE_GEMINI_MODEL: 'gemini-neon' })).toBeNull();
    expect(getGeminiConfig({ DOODLE_GEMINI_ENABLED: '1', DOODLE_GEMINI_PROJECT: 'other' })).toBeNull();
  });
  it('allows guess and experimental draw switches separately; legacy enable means guessing only', () => {
    expect(getGeminiConfig({DOODLE_GEMINI_ENABLED:'1'},'draw')).toBeNull();
    expect(getGeminiConfig({DOODLE_GEMINI_GUESS_ENABLED:'1'},'guess')).toEqual(config);
    expect(getGeminiConfig({DOODLE_GEMINI_GUESS_ENABLED:'1'},'draw')).toBeNull();
    expect(getGeminiConfig({DOODLE_GEMINI_DRAW_ENABLED:'1'},'guess')).toBeNull();
    expect(getGeminiConfig({DOODLE_GEMINI_DRAW_ENABLED:'1',DOODLE_GEMINI_DRAW_MODEL:'gemini-helium'},'draw')).toEqual({project,model:'gemini-helium'});
    expect(getGeminiConfig({DOODLE_GEMINI_ENABLED:'0',DOODLE_GEMINI_DRAW_ENABLED:'1'},'draw')).toBeNull();
    expect(getGeminiConfig({DOODLE_GEMINI_ENABLED:'1',DOODLE_GEMINI_GUESS_ENABLED:'0'},'guess')).toBeNull();
  });
  it('emits exactly one sanitized diagnostic for accepted and rejected requests', async () => {
    const onDiagnostic=vi.fn();
    for(const [value,status,expected] of [
      [output(),200,{code:'ok'}],
      [{error:{message:'SECRET MESSAGE'}},403,{code:'http_error',status:403}],
      [{candidates:[{finishReason:'MAX_TOKENS'}]},200,{code:'finish_reason',reason:'MAX_TOKENS'}],
      [{candidates:[{finishReason:'SECRET MESSAGE'}]},200,{code:'finish_reason',reason:'OTHER'}],
      [{promptFeedback:{blockReason:'SAFETY'}},200,{code:'blocked'}],
      [{},200,{code:'invalid_response'}],
    ] as const) {
      onDiagnostic.mockClear();
      const t=createGeminiTransport(config,{getAccessToken:async()=>'fake',fetch:async()=>makeResponse(value,status),onDiagnostic});
      await t.generate('Guess',[image],'guess');
      expect(onDiagnostic).toHaveBeenCalledExactlyOnceWith(expected);
    }
    const t=createGeminiTransport(config,{getAccessToken:async()=>null,onDiagnostic});
    onDiagnostic.mockClear(); await t.generate('Guess',[image],'guess');
    expect(onDiagnostic).toHaveBeenCalledExactlyOnceWith({code:'auth_error'});
  });
  it('sends one stateless authenticated global request and excludes thoughts', async () => {
    const { mock, auth, transport } = fixture();
    expect(await transport.generate('Guess', [image], 'guess')).toBe('Penguin with umbrella');
    expect(auth).toHaveBeenCalledTimes(1); expect(mock).toHaveBeenCalledTimes(1);
    const [url, init] = mock.mock.calls[0];
    expect(url).toBe(`https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/gemini-3.5-flash-lite:generateContent`);
    expect(init?.headers).toEqual({ Authorization: 'Bearer test-token-not-a-secret', 'Content-Type': 'application/json' });
    expect(init?.method).toBe('POST'); expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body))).toEqual({ systemInstruction: { parts: [{ text: 'Guess' }] }, contents: [{ role: 'user', parts: [image] }], generationConfig: { candidateCount: 1, maxOutputTokens: 48, thinkingConfig: { thinkingLevel: 'MINIMAL', includeThoughts: false } } });
  });
  it('uses supported thinking levels and bounded JSON mode for drawing', async () => {
    const reply = output('{}');
    for (const model of GEMINI_MODELS) {
      const mock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => makeResponse(reply));
      const transport = createGeminiTransport({ project, model }, { fetch: mock, getAccessToken: async () => 'fake' });
      expect(await transport.generate('Draw', [{ text: 'A penguin' }], 'draw')).toBe('{}');
      expect(JSON.parse(String(mock.mock.calls[0][1]?.body)).generationConfig).toEqual({ candidateCount: 1, maxOutputTokens: 1800, thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false }, responseMimeType: 'application/json' });
      await transport.generate('Guess', [image], 'guess');
      expect(JSON.parse(String(mock.mock.calls[1][1]?.body)).generationConfig.thinkingConfig.thinkingLevel).toBe(model === 'gemini-4-hydrogen' ? 'LOW' : 'MINIMAL');
    }
  });
  it('rejects invalid inputs before auth, and never retries failed responses', async () => {
    const { mock, auth, transport } = fixture(output(), 429);
    expect(await transport.generate('Guess', [], 'guess')).toBeNull();
    expect(await transport.generate('Draw', [image], 'draw')).toBeNull();
    expect(await transport.generate('Guess', [image, image], 'guess')).toBeNull();
    expect(await transport.generate('Guess', [{ inlineData: { mimeType: 'image/svg+xml', data: 'YWJj' } }], 'guess')).toBeNull();
    expect(await transport.generate('Guess', [{ inlineData: { mimeType: 'image/png', data: 'a'.repeat(2_000_004) } }], 'guess')).toBeNull();
    expect(auth).not.toHaveBeenCalled(); expect(mock).not.toHaveBeenCalled();
    expect(await transport.generate('Guess', [image], 'guess')).toBeNull();
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it('rejects blocked, truncated, malformed and non-text output', async () => {
    for (const value of [null, {}, { promptFeedback: { blockReason: 'SAFETY' }, ...output() }, { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'partial' }] } }] }, { candidates: [{ finishReason: 'STOP', content: { parts: [{ functionCall: { name: 'x' } }] } }] }, { candidates: [{ finishReason: 'STOP', safetyRatings: [{ blocked: true }], content: { parts: [{ text: 'blocked' }] } }] }]) {
      expect(await fixture(value).transport.generate('Guess', [image], 'guess')).toBeNull();
    }
    const bad = createGeminiTransport(config, { getAccessToken: async () => 'fake', fetch: async () => new Response('not json') });
    expect(await bad.generate('Guess', [image], 'guess')).toBeNull();
  });
  it('reports only complete numeric usage metadata, including blocked outcomes', async () => {
    const onUsage = vi.fn();
    const make = (usageMetadata: unknown, blocked = false, status = 200) => createGeminiTransport(config, {
      getAccessToken: async () => 'fake',
      fetch: async () => makeResponse({ ...output(), usageMetadata, ...(blocked ? { promptFeedback: { blockReason: 'SAFETY' } } : {}) }, status),
      onUsage,
    });
    expect(await make({ promptTokenCount: 10, candidatesTokenCount: 5, thoughtsTokenCount: 3 }).generate('Guess', [image], 'guess')).toBe('Penguin with umbrella');
    expect(onUsage).toHaveBeenLastCalledWith({ inputTokens: 10, outputTokens: 5, thinkingTokens: 3 });
    expect(await make({ promptTokenCount: 10, candidatesTokenCount: 0, totalTokenCount: 10 }, true).generate('Guess', [image], 'guess')).toBeNull();
    expect(onUsage).toHaveBeenLastCalledWith({ inputTokens: 10, outputTokens: 0, thinkingTokens: 0 });
    expect(await make({ promptTokenCount: 10, candidatesTokenCount: 2, thoughtsTokenCount: 4 }, false, 429).generate('Guess', [image], 'guess')).toBeNull();
    expect(onUsage).toHaveBeenLastCalledWith({ inputTokens: 10, outputTokens: 2, thinkingTokens: 4 });
    for (const metadata of [null, {}, { promptTokenCount: 5, candidatesTokenCount: 1 }, { promptTokenCount: 5, candidatesTokenCount: 1, totalTokenCount: 100 }, { promptTokenCount: '5', candidatesTokenCount: 1, thoughtsTokenCount: 0 }, { promptTokenCount: -1, candidatesTokenCount: 1, thoughtsTokenCount: 0 }, { promptTokenCount: 5, candidatesTokenCount: 1, thoughtsTokenCount: 1.5 }]) {
      expect(await make(metadata).generate('Guess', [image], 'guess')).toBe('Penguin with umbrella');
    }
    expect(onUsage).toHaveBeenCalledTimes(3);
  });
  it('cancels oversized response streams without buffering a full body', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(32_001));
        controller.enqueue(new Uint8Array(32_000));
      },
      cancel,
    });
    const transport = createGeminiTransport(config, { getAccessToken: async () => 'fake', fetch: async () => new Response(stream) });
    expect(await transport.generate('Guess', [image], 'guess')).toBeNull();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
  it('enforces one shared auth/request deadline, and never invokes generation after auth timeout', async () => {
    let release!: (token: string) => void;
    const mock = vi.fn(async () => makeResponse(output()));
    const transport = createGeminiTransport(config, { getAccessToken: () => new Promise(resolve => { release = resolve; }), fetch: mock, timeoutMs: 10 });
    expect(await transport.generate('Guess', [image], 'guess')).toBeNull();
    release('late'); await Promise.resolve();
    expect(mock).not.toHaveBeenCalled();
    let signal: AbortSignal | null | undefined;
    const hanging: typeof fetch = (_url, init) => { signal = init?.signal; return new Promise(() => {}); };
    const slow = createGeminiTransport(config, { getAccessToken: async () => 'fake', fetch: hanging, timeoutMs: 10 });
    expect(await slow.generate('Guess', [image], 'guess')).toBeNull();
    expect(signal?.aborted).toBe(true);
  });
});
