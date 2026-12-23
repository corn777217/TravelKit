// Anthropic Claude：用官方 SDK 從瀏覽器直接呼叫
const SDK_URL = 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.25.0/+esm';
// 遇到安全分類器拒絕時，由伺服器自動改用建議的備援模型重跑（Haiku 不支援）
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);

let sdk;
async function client(apiKey) {
  if (!sdk) {
    try {
      sdk = (await import(SDK_URL)).default;
    } catch {
      throw new Error('無法載入 Claude SDK，請確認網路連線');
    }
  }
  return new sdk({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

function withFallback(params) {
  if (FALLBACK_MODELS.has(params.model)) {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }
  return params;
}

// 取出最後一個模型（含備援）產生的文字
function finalText(msg) {
  if (msg.stop_reason === 'refusal') throw new Error('AI 拒絕處理這個內容，請換張照片或換個模型再試');
  if (msg.stop_reason === 'max_tokens') throw new Error('內容太長被截斷，請減少每次的照片張數分批翻譯');
  let start = 0;
  msg.content.forEach((b, i) => { if (b.type === 'fallback') start = i + 1; });
  return msg.content.slice(start).filter((b) => b.type === 'text').map((b) => b.text).join('');
}

function friendly(err) {
  const A = sdk;
  if (err?.name === 'AbortError' || (A && err instanceof A.APIUserAbortError)) return Object.assign(new Error('已取消'), { aborted: true });
  if (A) {
    if (err instanceof A.AuthenticationError) return new Error('API Key 無效，請到「設定」確認');
    if (err instanceof A.PermissionDeniedError) return new Error('這個 API Key 沒有使用此模型的權限');
    if (err instanceof A.NotFoundError) return new Error('找不到這個模型，請到「設定」換一個');
    if (err instanceof A.RateLimitError) return new Error('請求太頻繁或額度不足，請稍後再試');
    if (err instanceof A.BadRequestError) return new Error(`請求被拒：${err.error?.error?.message || err.message}`);
    if (err instanceof A.InternalServerError) return new Error('Claude 服務暫時忙碌，請稍後再試');
    if (err instanceof A.APIConnectionError) return new Error('連不到 Claude，請確認網路連線');
  }
  return err instanceof Error ? err : new Error(String(err));
}

const nullable = (type) => ({ anyOf: [{ type }, { type: 'null' }] });
export const schemaStyle = { nullable };

// images: [{ mime, data(base64) }]
// 看圖請求：菜單、收據、一般照片共用
export async function vision({ apiKey, model, system, schema, images, hint, signal, onDelta }) {
  const c = await client(apiKey);
  try {
    const stream = c.beta.messages.stream(withFallback({
      model,
      max_tokens: 32000,
      system,
      output_config: { effort: 'low', format: { type: 'json_schema', schema } },
      messages: [{
        role: 'user',
        content: [
          ...images.map((im) => ({ type: 'image', source: { type: 'base64', media_type: im.mime, data: im.data } })),
          { type: 'text', text: hint },
        ],
      }],
    }), { signal });
    stream.on('text', (d) => onDelta?.(d));
    return finalText(await stream.finalMessage());
  } catch (e) {
    throw friendly(e);
  }
}

export async function short({ apiKey, model, system, schema, text }) {
  const c = await client(apiKey);
  try {
    const msg = await c.beta.messages.create(withFallback({
      model,
      max_tokens: 4000,
      system,
      output_config: { effort: 'low', format: { type: 'json_schema', schema } },
      messages: [{ role: 'user', content: text }],
    }));
    return finalText(msg);
  } catch (e) {
    throw friendly(e);
  }
}

export async function test({ apiKey, model }) {
  const c = await client(apiKey);
  try {
    await c.models.retrieve(model);
  } catch (e) {
    throw friendly(e);
  }
}
