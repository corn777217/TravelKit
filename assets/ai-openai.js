// OpenAI GPT：Responses API，從瀏覽器直接呼叫（api.openai.com 允許 CORS）
const BASE = 'https://api.openai.com/v1';

function httpError(status, message) {
  const m = message ? `（${message}）` : '';
  if (status === 401) return new Error('API Key 無效，請到「設定」確認');
  if (status === 403) return new Error(`這個 API Key 沒有權限使用此模型${m}`);
  if (status === 404) return new Error(`找不到這個模型，請到「設定」換一個${m}`);
  if (status === 429) {
    return /quota|billing/i.test(message || '')
      ? new Error('OpenAI 額度不足，請到 OpenAI 後台儲值或檢查用量上限')
      : new Error('請求太頻繁，請稍後再試');
  }
  if (status === 400) return new Error(`請求被拒${m}`);
  if (status >= 500) return new Error('OpenAI 服務暫時忙碌，請稍後再試');
  return new Error(`OpenAI 回應 ${status}${m}`);
}

async function request(path, { apiKey, body, signal, method = 'POST' }) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: { authorization: `Bearer ${apiKey}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw Object.assign(new Error('已取消'), { aborted: true });
    throw new Error('連不到 OpenAI，請確認網路連線');
  }
  if (!res.ok) {
    let msg = '';
    try { msg = (await res.json()).error?.message || ''; } catch { /* 非 JSON */ }
    throw httpError(res.status, msg);
  }
  return res;
}

// 讀 SSE 串流，回傳最後的 response 物件
async function readStream(res, onDelta) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  let final = null;
  const handle = (chunk) => {
    const data = chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') return;
    const ev = JSON.parse(data);
    if (ev.type === 'response.output_text.delta') onDelta?.(ev.delta || '');
    else if (ev.type === 'response.completed' || ev.type === 'response.incomplete' || ev.type === 'response.failed') final = ev.response;
    else if (ev.type === 'error') throw new Error(`OpenAI 錯誤：${ev.message || ev.error?.message || '未知'}`);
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
  return final;
}

function outputText(resp) {
  if (resp.status === 'failed') throw new Error(`OpenAI 處理失敗：${resp.error?.message || '未知原因'}`);
  if (resp.status === 'incomplete') {
    const why = resp.incomplete_details?.reason;
    if (why === 'max_output_tokens') throw new Error('內容太長被截斷，請減少每次的照片張數分批翻譯');
    throw new Error(`AI 未完成回應（${why || '未知原因'}）`);
  }
  const parts = (resp.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || []);
  if (parts.some((p) => p.type === 'refusal')) throw new Error('AI 拒絕處理這個內容，請換張照片或換個模型再試');
  return parts.filter((p) => p.type === 'output_text').map((p) => p.text).join('');
}

export const schemaStyle = { nullable: (type) => ({ type: [type, 'null'] }) };

const format = (name, schema) => ({ format: { type: 'json_schema', name, schema, strict: true } });

// images: [{ mime, data(base64) }]
// 看圖請求：菜單、收據、一般照片共用
export async function vision({ apiKey, model, system, schema, images, hint, signal, onDelta }) {
  const res = await request('/responses', {
    apiKey,
    signal,
    body: {
      model,
      stream: true,
      store: false,
      max_output_tokens: 32000,
      reasoning: { effort: 'low' },
      instructions: system,
      input: [{
        role: 'user',
        content: [
          ...images.map((im) => ({ type: 'input_image', image_url: `data:${im.mime};base64,${im.data}`, detail: 'high' })),
          { type: 'input_text', text: hint },
        ],
      }],
      text: format('result', schema),
    },
  });
  try {
    return outputText(await readStream(res, onDelta));
  } catch (e) {
    if (e?.name === 'AbortError') throw Object.assign(new Error('已取消'), { aborted: true });
    throw e;
  }
}

export async function short({ apiKey, model, system, schema, text }) {
  const res = await request('/responses', {
    apiKey,
    body: {
      model,
      store: false,
      max_output_tokens: 8000,
      reasoning: { effort: 'low' },
      instructions: system,
      input: [{ role: 'user', content: [{ type: 'input_text', text }] }],
      text: format('result', schema),
    },
  });
  return outputText(await res.json());
}

export async function test({ apiKey, model }) {
  await request(`/models/${encodeURIComponent(model)}`, { apiKey, method: 'GET' });
}
