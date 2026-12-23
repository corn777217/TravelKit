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

// 看圖翻譯的共用流程：轉 base64、組提示、串流、解析 JSON
async function runVision({ provider, apiKey, model, blobs, lang, currency, signal, onProgress, onPartial, onStatus, what, system, schema }) {
  const p = impl(provider, apiKey);
  const images = await Promise.all(blobs.map(async (b) => ({ mime: b.type || 'image/jpeg', data: await blobToBase64(b) })));
  const hint = [
    `共 ${blobs.length} 張照片（${what}）。`,
    lang && lang !== 'auto' ? `原文語言：${langOf(lang).en}。` : '原文語言：請自行判斷。',
    currency && currency !== 'auto' ? `價格幣別：${currency}。` : '價格幣別：請自行判斷。',
  ].join('\n');
  let acc = '';
  const text = await p.vision({
    apiKey, model, images, hint, signal, onStatus,
    onDelta: (d) => {
      acc += d;
      onProgress?.(acc.length);
      // 有物件結束時才重新解析，避免每個片段都掃一次
      if (onPartial && d.includes('}')) onPartial(partialItems(acc), acc);
    },
    system,
    schema: schema(p.schemaStyle.nullable),
  });
  return parseJson(text);
}

export async function translateMenu(opts) {
  const data = await runVision({ ...opts, what: '菜單', system: MENU_SYSTEM, schema: menuSchema });
  data.items = (data.items || []).filter((it) => it.name_original || it.name_zh);
  return data;
}

// ---- 收據翻譯 ----
const receiptSchema = (nullable) => ({
  type: 'object',
  additionalProperties: false,
  required: ['language', 'receipts'],
  properties: {
    language: { type: 'string', enum: [...LANGS.map((l) => l.code), 'other'] },
    receipts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['store_name', 'store_name_zh', 'date', 'time', 'currency', 'items', 'subtotal', 'tax', 'tax_included',
          'tax_note_zh', 'discount', 'service_charge', 'total', 'payment_zh', 'tax_free', 'notes_zh'],
        properties: {
          store_name: { type: 'string' },
          store_name_zh: { type: 'string' },
          date: { type: 'string' },
          time: { type: 'string' },
          currency: { type: 'string' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name_original', 'name_zh', 'qty', 'unit_price', 'amount', 'note_zh'],
              properties: {
                name_original: { type: 'string' },
                name_zh: { type: 'string' },
                qty: nullable('number'),
                unit_price: nullable('number'),
                amount: nullable('number'),
                note_zh: { type: 'string' },
              },
            },
          },
          subtotal: nullable('number'),
          tax: nullable('number'),
          tax_included: { type: 'boolean' },
          tax_note_zh: { type: 'string' },
          discount: nullable('number'),
          service_charge: nullable('number'),
          total: nullable('number'),
          payment_zh: { type: 'string' },
          tax_free: { type: 'boolean' },
          notes_zh: { type: 'string' },
        },
      },
    },
  },
});

const RECEIPT_SYSTEM = `You translate receipts and bills for a traveler from Taiwan so they can check what they paid for. You receive photos of one or more receipts: a long receipt may span several photos, and different photos may be different receipts. Group the content into receipts, in photo order.

For each receipt:
- store_name: the store name as printed; store_name_zh: its Traditional Chinese name or a helpful translation, or an empty string when it adds nothing.
- date and time: as printed, normalized to YYYY-MM-DD and HH:MM when possible; empty strings when absent.
- items: every purchased line, in order. name_original exactly as printed; name_zh: what the product or dish actually is, in natural Traditional Chinese as used in Taiwan (expand abbreviations and half-width katakana, e.g. "ｵｰｶﾞﾆｯｸ牛乳" → "有機牛奶"). qty, unit_price and amount (the line total) as printed, or null. Discount or coupon lines are items with a negative amount. note_zh: short Traditional Chinese notes printed for that line such as 免稅, 折扣, 會員價, 外帶, 輕減稅率 8%; otherwise an empty string.
- subtotal, tax, discount (total discount as a positive number), service_charge, total: the numbers as printed, or null. tax_included: true when the item prices already include tax. tax_note_zh: the tax breakdown in Traditional Chinese (e.g. "10% 對象 ¥1,100（內含稅 ¥100）"), or an empty string.
- payment_zh: how it was paid in Traditional Chinese, with the card or wallet brand, amount tendered and change when printed (e.g. "現金 ¥5,000，找零 ¥320"); empty string when absent.
- tax_free: true when this is a tax-free (duty-free) purchase.
- notes_zh: what the traveler should know, in Traditional Chinese: return or exchange rules, tax-free procedures, points earned, warranty, anything unusual. Empty string when there is nothing.
- currency: the ISO 4217 code of the amounts.

Never invent or recalculate numbers: copy what is printed and use null for anything not printed. If a photo is not a receipt or cannot be read, say so in notes_zh of the nearest receipt.`;

export async function translateReceipt(opts) {
  const data = await runVision({ ...opts, onPartial: null, what: '收據', system: RECEIPT_SYSTEM, schema: receiptSchema });
  data.receipts = (data.receipts || []).map((r) => ({ ...r, items: (r.items || []).filter((it) => it.name_original || it.name_zh) }));
  return data;
}

// ---- 一般照片翻譯（告示、標示、商品、藥品說明…） ----
const photoSchema = (nullable) => ({
  type: 'object',
  additionalProperties: false,
  required: ['language', 'currency', 'summary_zh', 'highlights', 'blocks', 'prices'],
  properties: {
    language: { type: 'string', enum: [...LANGS.map((l) => l.code), 'other'] },
    currency: { type: 'string' },
    summary_zh: { type: 'string' },
    highlights: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['level', 'text_zh'],
        properties: { level: { type: 'string', enum: ['warning', 'info'] }, text_zh: { type: 'string' } },
      },
    },
    blocks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['original', 'translation_zh'],
        properties: { original: { type: 'string' }, translation_zh: { type: 'string' } },
      },
    },
    prices: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['label_zh', 'amount'],
        properties: { label_zh: { type: 'string' }, amount: nullable('number') },
      },
    },
  },
});

const PHOTO_SYSTEM = `You translate photos for a traveler from Taiwan: signs and notices, product packaging and labels, medicine instructions, tickets, forms, price tags, timetables and the like.

- summary_zh: one or two sentences in Traditional Chinese (Taiwan usage) saying what this is and the main point, e.g. "這是感冒藥，成人一天三次、每次 2 錠，飯後服用。"
- highlights: the points the traveler must not miss, each with level "warning" (prohibitions, dangers, allergens and ingredients of concern such as alcohol, pork, beef, nuts, shellfish or gelatin, dosage and age limits, expiry dates, penalties) or "info" (opening hours, deadlines, how to use, where to go). Short Traditional Chinese sentences. Empty when there are none.
- blocks: all readable text in reading order, grouped into meaningful blocks (a title, a paragraph, a list item, a table row), with broken lines merged. original as printed, translation_zh in natural Traditional Chinese. Skip pure decoration and repeated boilerplate.
- prices: price tags or fees shown, each with a Traditional Chinese label and the amount as printed (null when unreadable). Empty when there are none.
- currency: the ISO 4217 code of the prices, or an empty string when there are none.
- language: the main language code; "other" if none of the listed codes fit.

Do not invent content that is not in the photo. If something cannot be read, say so in highlights as info.`;

export async function translatePhoto(opts) {
  return runVision({ ...opts, onPartial: null, what: '一般照片', system: PHOTO_SYSTEM, schema: photoSchema });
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
