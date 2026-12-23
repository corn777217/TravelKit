// AI 翻譯：共用提示詞與輸出格式，依設定的服務商（Gemini／OpenAI／Anthropic）送出
// API Key 只存在這個瀏覽器，照片直接從瀏覽器傳給服務商
import { LANGS, langOf, PROVIDERS } from './data.js';
import * as gemini from './ai-gemini.js';
import * as openai from './ai-openai.js';
import * as anthropic from './ai-anthropic.js';

const IMPL = { gemini, openai, anthropic };

function impl(provider, apiKey) {
  const p = IMPL[provider];
  if (!p) throw new Error('未知的 AI 服務商');
  if (!apiKey) throw new Error(`請先在「設定」填入 ${PROVIDERS[provider].name} 的 API Key`);
  return p;
}

async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(s);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('AI 回傳的格式不正確，請再試一次');
  }
}

// ---- 菜單翻譯 ----
const menuSchema = (nullable) => ({
  type: 'object',
  additionalProperties: false,
  required: ['restaurant_name', 'language', 'currency', 'extra_percent', 'notes_zh', 'items'],
  properties: {
    restaurant_name: { type: 'string' },
    language: { type: 'string', enum: [...LANGS.map((l) => l.code), 'other'] },
    currency: { type: 'string' },
    extra_percent: { type: 'number' },
    notes_zh: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['category_original', 'category_zh', 'name_original', 'name_zh', 'variant_original', 'variant_zh',
          'description_zh', 'price', 'price_text', 'tags'],
        properties: {
          category_original: { type: 'string' },
          category_zh: { type: 'string' },
          name_original: { type: 'string' },
          name_zh: { type: 'string' },
          variant_original: { type: 'string' },
          variant_zh: { type: 'string' },
          description_zh: { type: 'string' },
          price: nullable('number'),
          price_text: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
});

const MENU_SYSTEM = `You translate restaurant menus for a traveler from Taiwan who will order from your translation. You receive one or more photos of the same restaurant's menu (possibly several pages, possibly overlapping).

Extract every orderable item visible in the photos, in menu order. Do not skip, merge or invent items; if the same item appears in more than one photo, list it once.

For each item:
- name_original: the name exactly as printed, in the original script.
- name_zh: a natural Traditional Chinese name as used in Taiwan. Prefer the names Taiwanese diners already know (e.g. 親子丼, 豚骨拉麵, 部隊鍋, 打拋豬).
- description_zh: what the dish is (main ingredients, cooking method, how it is served) in at most about 30 Traditional Chinese characters; translate the printed description if there is one. Use an empty string when the name already says it all.
- If an item has several sizes or options with different prices, output one entry per priced option and fill variant_original / variant_zh (e.g. 大盛り / 大碗). Otherwise leave both empty.
- price: the number printed for that entry in the menu's currency, without conversion; null when there is no price (market price, ask staff, sold out). price_text: the printed price text as is (e.g. "¥1,200（税込）").
- tags: the labels printed or marked on the menu for that item — recommended, popular, chef's choice, new, limited, spiciness level, vegetarian or allergen icons and the like — each translated into short Traditional Chinese (2 to 5 characters). Also add 辣, 生食, 含酒精 or 素食 when the name or menu makes it clear. Nothing else; an empty array when there are none.
- category_original / category_zh: the menu section the item is under; empty strings when there is none.

For the whole menu:
- restaurant_name: the restaurant's name if it is visible, otherwise an empty string.
- language: the menu's main language code; "other" if none of the listed codes fit.
- currency: the ISO 4217 code of the prices, from the symbols and the country the language suggests.
- extra_percent: the percentage added on top of the printed prices (service charge plus tax not included in the prices) when the menu states it, e.g. 10 for "+10% service charge"; otherwise 0.
- notes_zh: in Traditional Chinese, anything a diner should know: tax and service rules, minimum order, set-menu rules, time limits, and any photo that is not a menu or could not be read. Empty string when there is nothing.`;

// 從尚未完成的 JSON 文字中，取出 items 陣列裡已經完整的品項（串流時先顯示）
export function partialItems(text) {
  const k = text.indexOf('"items"');
  const start = k < 0 ? -1 : text.indexOf('[', k);
  if (start < 0) return [];
  const out = [];
  let depth = 0;
  let inStr = false;
  let esc = false;
  let from = -1;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '{') { if (depth++ === 0) from = i; }
    else if (ch === '}') {
      if (--depth === 0 && from >= 0) {
        try { out.push(JSON.parse(text.slice(from, i + 1))); } catch { /* 略過 */ }
        from = -1;
      }
    } else if (ch === ']' && depth === 0) break;
  }
  return out.filter((it) => it.name_original || it.name_zh);
}

export async function translateMenu({ provider, apiKey, model, blobs, lang, currency, signal, onProgress, onPartial, onStatus }) {
  const p = impl(provider, apiKey);
  const images = await Promise.all(blobs.map(async (b) => ({ mime: b.type || 'image/jpeg', data: await blobToBase64(b) })));
  const hint = [
    `共 ${blobs.length} 張照片。`,
    lang && lang !== 'auto' ? `菜單語言：${langOf(lang).en}。` : '菜單語言：請自行判斷。',
    currency && currency !== 'auto' ? `價格幣別：${currency}。` : '價格幣別：請自行判斷。',
  ].join('\n');
  let acc = '';
  const text = await p.menu({
    apiKey, model, images, hint, signal, onStatus,
    onDelta: (d) => {
      acc += d;
      onProgress?.(acc.length);
      // 有物件結束時才重新解析，避免每個片段都掃一次
      if (onPartial && d.includes('}')) onPartial(partialItems(acc), acc);
    },
    system: MENU_SYSTEM,
    schema: menuSchema(p.schemaStyle.nullable),
  });
  const data = parseJson(text);
  data.items = (data.items || []).filter((it) => it.name_original || it.name_zh);
  return data;
}

// ---- 點餐備註翻譯 ----
const NOTE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['translations'],
  properties: { translations: { type: 'array', items: { type: 'string' } } },
};

export async function translateNotes({ provider, apiKey, model, texts, lang }) {
  const p = impl(provider, apiKey);
  const L = langOf(lang);
  const text = await p.short({
    apiKey, model,
    system: `You translate a restaurant customer's order notes from Traditional Chinese into ${L.en}. Write each as the customer would politely say it to the staff, short and clear, in the natural local wording. Keep dish names in their local form. Return exactly one translation per input, in the same order.`,
    schema: NOTE_SCHEMA,
    text: JSON.stringify(texts),
  });
  const out = parseJson(text).translations || [];
  return texts.map((_, i) => out[i] || '');
}

export async function testKey({ provider, apiKey, model }) {
  await impl(provider, apiKey).test({ apiKey, model });
  return true;
}
