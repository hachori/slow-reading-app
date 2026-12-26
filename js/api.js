// Gemini 호출. 키는 요청 머리글로만 보내고 주소에 넣지 않는다.
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
export const READER = 'gemini-3.5-flash-lite';
export const TEACHER = 'gemini-helium';

const IDLE_MS = 120e3;
// 실패한 요청도 하루 한도에서 빠지므로 띄엄띄엄 두 번만 다시 한다.
const BUSY_WAITS = [20e3, 90e3];

export class ApiError extends Error {
  constructor(kind, detail = '') { super(`${kind}: ${detail}`); this.kind = kind; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 생각하는 동안에도 글이 조금씩 오도록 스트리밍으로 받는다.
// 아이폰 사파리는 오랫동안 아무것도 오지 않는 연결을 끊는다.
// onSent: 구글이 요청을 받았을 때(혼잡 오류 포함), onRetry: 다시 시도하기 전에 불린다.
export async function askJson({ key, model, parts, schema, onSent, onRetry, pause = sleep }) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await askOnce({ key, model, parts, schema, onSent });
    } catch (e) {
      const wait = {
        busy: BUSY_WAITS[attempt],
        minute: attempt < 3 && (e.wait || 30e3),
        // 화면을 껐다 켜면 연결이 끊긴다. 인터넷이 되면 한 번만 다시 해 본다.
        offline: attempt === 0 && globalThis.navigator?.onLine !== false && 2e3,
      }[e.kind];
      if (!wait) throw e;
      onRetry?.(e.kind);
      await pause(wait);
    }
  }
}

async function askOnce({ key, model, parts, schema, onSent }) {
  const ctrl = new AbortController();
  let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), IDLE_MS); };
  alive();
  try {
    let res;
    try {
      res = await fetch(`${BASE}${model}:streamGenerateContent?alt=sse`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseJsonSchema: schema,
            thinkingConfig: { thinkingLevel: 'HIGH', includeThoughts: true },
          },
        }),
      });
    } catch (e) {
      throw new ApiError(ctrl.signal.aborted ? 'busy' : 'offline', e.message);
    }
    if (res.ok || res.status >= 500) onSent?.();
    if (!res.ok) throw await readError(res);

    let text = '';
    let finish = '';
    try {
      for await (const chunk of events(res.body, alive)) {
        if (chunk.error) throw errorFrom(chunk.error.code, chunk);
        if (chunk.promptFeedback?.blockReason) throw new ApiError('blocked', chunk.promptFeedback.blockReason);
        const c = chunk.candidates?.[0];
        for (const p of c?.content?.parts || []) if (p.text && !p.thought) text += p.text;
        if (c?.finishReason) finish = c.finishReason;
      }
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(ctrl.signal.aborted ? 'busy' : 'offline', e.message);
    }
    if (!finish) throw new ApiError('offline', '답이 중간에 끊김');
    if (finish !== 'STOP') throw new ApiError(finish === 'MAX_TOKENS' ? 'bad' : 'blocked', finish);
    try { return JSON.parse(text); } catch { throw new ApiError('bad', 'JSON이 아님'); }
  } finally {
    clearTimeout(timer);
  }
}

export async function* events(body, alive = () => {}) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    alive();
    buf += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
    const lines = buf.split(/\r?\n/);
    buf = lines.pop();
    for (const line of lines) if (line.startsWith('data:')) yield JSON.parse(line.slice(5));
    if (done) return;
  }
}

async function readError(res) {
  let body = {};
  try { body = await res.json(); } catch { /* 본문이 없을 수 있다 */ }
  if (Array.isArray(body)) body = body[0] || {};
  return errorFrom(res.status, body);
}

export function errorFrom(status, body) {
  const err = body.error || {};
  const details = err.details || [];
  const msg = err.message || '';
  if (status === 429) {
    const quota = JSON.stringify(details) + msg;
    if (/PerDay|per day/i.test(quota)) return new ApiError('day', msg);
    const e = new ApiError('minute', msg);
    const delay = details.find((d) => d.retryDelay)?.retryDelay;
    if (delay) e.wait = Math.min(90, parseFloat(delay) + 1) * 1e3;
    return e;
  }
  if (status === 401 || status === 403 || /API key/i.test(msg)) return new ApiError('key', msg);
  if (status >= 500) return new ApiError('busy', msg);
  return new ApiError('bad', msg);
}

// 요청 한도를 쓰지 않고 키만 확인한다.
export async function testKey(key) {
  let res;
  try { res = await fetch(BASE + TEACHER, { headers: { 'x-goog-api-key': key } }); }
  catch { throw new ApiError('offline'); }
  if (!res.ok) throw await readError(res);
}

export const ERROR_TEXT = {
  key: 'API 키가 맞지 않아요. 설정에서 키를 다시 넣어 주세요.',
  day: '오늘 쓸 수 있는 무료 요청을 다 썼어요.',
  minute: '잠깐 사이에 요청이 많았어요. 조금 뒤에 다시 시도해 주세요.',
  busy: '구글 서버가 붐벼요. 조금 뒤에 다시 시도해 주세요.',
  offline: '연결이 끊겼어요. 인터넷을 확인하고 다시 시도해 주세요.',
  blocked: '구글이 이 본문의 답을 막았어요. 다시 시도하거나 다른 페이지를 올려 주세요.',
  bad: '답이 제대로 오지 않았어요. 다시 시도해 주세요.',
};
