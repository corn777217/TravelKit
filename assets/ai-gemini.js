// Google Gemini：Interactions API，從瀏覽器直接呼叫
// 注意：不送 Api-Revision header，該 header 會讓瀏覽器的 CORS 預檢被拒（403）
const BASE = 'https://generativelanguage.googleapis.com/v1beta';

function apiError(status, err) {
  const msg = err?.message || '';
  const reason = (err?.details || []).map((d) => d.reason).filter(Boolean).join(',') + ` ${err?.status || ''}`;
  const m = msg ? `（${msg}）` : '';
  if (/API_KEY_INVALID|API key not valid/i.test(reason + msg) || status === 401) return new Error('API Key 無效或尚未生效（新 Key 約需 1 分鐘），請到「設定」確認');
  if (/location is not supported/i.test(msg)) return new Error('目前所在地區無法使用 Gemini API');
  if (status === 429 || /RESOURCE_EXHAUSTED/.test(reason)) return new Error('Gemini 免費額度已用完（每分鐘或每日上限），請稍後再試，或到「設定」改用其他服務商');
  if (status === 403) return new Error(`這個 API Key 沒有權限${m}`);
  if (status === 404) return new Error(`找不到這個模型，請到「設定」換一個${m}`);
  if (status === 400) return new Error(`請求被拒${m}`);
  const detail = [status, err?.status, msg].filter(Boolean).join(' ');
  if (status === 503) return new Error(`Gemini 目前負載過高，已自動重試仍失敗，請稍後再試或改用其他模型（${detail}）`);
  if (status >= 500) return new Error(`Gemini 伺服器錯誤（${detail}）`);
  return new Error(`Gemini 回應 ${status}${m}`);
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('已取消'), { aborted: true })); }, { once: true });
});
const RETRY_DELAYS = [1500, 4000]; // 5xx 時自動重試兩次

async function request(path, { apiKey, body, signal, method = 'POST', onRetry }) {
  const payload = body ? JSON.stringify(body) : undefined;
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(BASE + path, {
        method,
        headers: { 'x-goog-api-key': apiKey, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: payload,
        signal,
      });
    } catch (e) {
      if (e?.name === 'AbortError') throw Object.assign(new Error('已取消'), { aborted: true });
      throw new Error('連不到 Gemini，請確認網路連線');
    }
    if (res.ok) return res;
    let err = null;
    let rawText = '';
    try {
      rawText = await res.text();
      const j = JSON.parse(rawText);
      err = (Array.isArray(j) ? j[0] : j)?.error || null;
    } catch { /* 非 JSON */ }
    console.warn('Gemini API 錯誤', res.status, rawText.slice(0, 2000));
    if (res.status >= 500 && attempt < RETRY_DELAYS.length) {
      onRetry?.(attempt + 1, res.status);
      await sleep(RETRY_DELAYS[attempt], signal);
      continue;
    }
    throw Object.assign(apiError(res.status, err), { status: res.status, raw: err?.message || rawText.slice(0, 300) });
  }
}

// 讀 SSE 串流，回傳 { text, interaction }
async function readStream(res, onDelta) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  let text = '';
  let final = null;
  const handle = (chunk) => {
    const data = chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') return;
    const ev = JSON.parse(data);
    const type = ev.event_type;
    if (type === 'step.delta' && ev.delta?.type === 'text') {
      text += ev.delta.text || '';
      onDelta?.(ev.delta.text || '');
    } else if (type === 'interaction.completed') final = ev.interaction;
    else if (type === 'error') throw new Error(`Gemini 錯誤：${ev.error?.message || '未知'}`);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    // 整段緩衝一起換行正規化：\r 與 \n 可能被切在兩個片段
    buf = (buf + value).replace(/\r\n/g, '\n');
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      handle(buf.slice(0, i));
      buf = buf.slice(i + 2);
    }
  }
  if (buf.trim()) handle(buf);
  if (!final) throw new Error('回應中斷，請再試一次');
  return { text, interaction: final };
}

function checkStatus(it) {
  if (it.status === 'incomplete') throw new Error('內容太長被截斷，請減少每次的照片張數分批翻譯');
  if (it.status === 'failed') throw new Error(`Gemini 處理失敗${it.error?.message ? `：${it.error.message}` : ''}`);
  if (it.status === 'cancelled') throw Object.assign(new Error('已取消'), { aborted: true });
}

function stepsText(it) {
  return (it.steps || []).filter((s) => s.type === 'model_output')
    .flatMap((s) => s.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

export const schemaStyle = { nullable: (type) => ({ type: [type, 'null'] }) };

const body = ({ model, system, schema, input, maxTokens, thinking, stream }) => ({
  model,
  input,
  system_instruction: system,
  generation_config: { max_output_tokens: maxTokens, ...(thinking ? { thinking_level: thinking } : {}) },
  response_format: { type: 'text', mime_type: 'application/json', schema },
  store: false,
  ...(stream ? { stream: true } : {}),
});

// 部分模型不支援某些 thinking_level：被拒時改用模型預設重送一次
async function withThinkingRetry(send, thinking) {
  try {
    return await send(thinking);
  } catch (e) {
    if (e.status === 400 && /thinking/i.test(e.raw || '')) return send(null);
    throw e;
  }
}

// images: [{ mime, data(base64) }]
// 看圖請求：菜單、收據、一般照片共用
export async function vision({ apiKey, model, system, schema, images, hint, signal, onDelta, onStatus }) {
  const input = [
    ...images.map((im) => ({ type: 'image', data: im.data, mime_type: im.mime })),
    { type: 'text', text: hint },
  ];
  const onRetry = (n, status) => onStatus?.(`Gemini 回應 ${status}，第 ${n} 次重試…`);
  const send = (stream) => withThinkingRetry((thinking) => request('/interactions', {
    apiKey, signal, onRetry, body: body({ model, system, schema, input, maxTokens: 32000, thinking, stream }),
  }), 'low');
  let res;
  try {
    res = await send(true);
  } catch (e) {
    if (!(e.status >= 500)) throw e;
    // 串流一直失敗時改用一般請求再試一次（看不到進度，但較單純）
    onStatus?.('改用非串流模式再試一次…');
    const it = await (await send(false)).json();
    checkStatus(it);
    return stepsText(it);
  }
  try {
    const { text, interaction } = await readStream(res, onDelta);
    checkStatus(interaction);
    return text || stepsText(interaction);
  } catch (e) {
    if (e?.name === 'AbortError') throw Object.assign(new Error('已取消'), { aborted: true });
    throw e;
  }
}

export async function short({ apiKey, model, system, schema, text }) {
  const res = await withThinkingRetry((thinking) => request('/interactions', {
    apiKey, body: body({ model, system, schema, input: [{ type: 'text', text }], maxTokens: 8000, thinking }),
  }), 'low');
  const it = await res.json();
  checkStatus(it);
  return stepsText(it);
}

export async function test({ apiKey, model }) {
  await request(`/models/${encodeURIComponent(model)}`, { apiKey, method: 'GET' });
}
