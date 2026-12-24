// 語言、幣別與給店員看的固定用語

export const LANGS = [
  { code: 'ja', zh: '日文', en: 'Japanese', cur: 'JPY',
    ph: { order: '注文をお願いします', total: '合計', note: '備考', extra: 'サービス料・税' } },
  { code: 'ko', zh: '韓文', en: 'Korean', cur: 'KRW',
    ph: { order: '주문할게요', total: '합계', note: '요청사항', extra: '봉사료·세금' } },
  { code: 'en', zh: '英文', en: 'English', cur: 'USD',
    ph: { order: "I'd like to order", total: 'Total', note: 'Note', extra: 'Service / tax' } },
  { code: 'th', zh: '泰文', en: 'Thai', cur: 'THB',
    ph: { order: 'ขอสั่งอาหาร', total: 'รวม', note: 'หมายเหตุ', extra: 'ค่าบริการ/ภาษี' } },
  { code: 'vi', zh: '越南文', en: 'Vietnamese', cur: 'VND',
    ph: { order: 'Cho tôi gọi món', total: 'Tổng cộng', note: 'Ghi chú', extra: 'Phí phục vụ / thuế' } },
  { code: 'zh-CN', zh: '簡體中文', en: 'Simplified Chinese', cur: 'CNY',
    ph: { order: '我要点餐', total: '合计', note: '备注', extra: '服务费／税' } },
  { code: 'zh-HK', zh: '粵語（香港）', en: 'Cantonese (Hong Kong, written)', cur: 'HKD',
    ph: { order: '唔該，我想落單', total: '合共', note: '備註', extra: '加一服務費' } },
  { code: 'fr', zh: '法文', en: 'French', cur: 'EUR',
    ph: { order: 'Je voudrais commander', total: 'Total', note: 'Remarque', extra: 'Service / taxes' } },
  { code: 'de', zh: '德文', en: 'German', cur: 'EUR',
    ph: { order: 'Ich möchte bestellen', total: 'Summe', note: 'Hinweis', extra: 'Service / Steuer' } },
  { code: 'it', zh: '義大利文', en: 'Italian', cur: 'EUR',
    ph: { order: 'Vorrei ordinare', total: 'Totale', note: 'Nota', extra: 'Servizio / tasse' } },
  { code: 'es', zh: '西班牙文', en: 'Spanish', cur: 'EUR',
    ph: { order: 'Quisiera pedir', total: 'Total', note: 'Nota', extra: 'Servicio / impuestos' } },
  { code: 'id', zh: '印尼文', en: 'Indonesian', cur: 'IDR',
    ph: { order: 'Saya mau pesan', total: 'Total', note: 'Catatan', extra: 'Servis / pajak' } },
  { code: 'ms', zh: '馬來文', en: 'Malay', cur: 'MYR',
    ph: { order: 'Saya nak pesan', total: 'Jumlah', note: 'Nota', extra: 'Caj perkhidmatan / cukai' } },
];

export const LANG_BY = Object.fromEntries(LANGS.map((l) => [l.code, l]));
export const langOf = (code) => LANG_BY[code] || LANG_BY.en;

export const CURRENCIES = [
  { code: 'TWD', zh: '新台幣', sym: 'NT$', dec: 0 },
  { code: 'JPY', zh: '日圓', sym: '¥', dec: 0 },
  { code: 'KRW', zh: '韓元', sym: '₩', dec: 0 },
  { code: 'USD', zh: '美元', sym: 'US$', dec: 2 },
  { code: 'EUR', zh: '歐元', sym: '€', dec: 2 },
  { code: 'GBP', zh: '英鎊', sym: '£', dec: 2 },
  { code: 'THB', zh: '泰銖', sym: '฿', dec: 2 },
  { code: 'VND', zh: '越南盾', sym: '₫', dec: 0 },
  { code: 'HKD', zh: '港幣', sym: 'HK$', dec: 2 },
  { code: 'MOP', zh: '澳門幣', sym: 'MOP$', dec: 2 },
  { code: 'CNY', zh: '人民幣', sym: 'CN¥', dec: 2 },
  { code: 'SGD', zh: '新加坡幣', sym: 'S$', dec: 2 },
  { code: 'MYR', zh: '馬幣', sym: 'RM', dec: 2 },
  { code: 'IDR', zh: '印尼盾', sym: 'Rp', dec: 0 },
  { code: 'PHP', zh: '菲律賓披索', sym: '₱', dec: 2 },
  { code: 'AUD', zh: '澳幣', sym: 'A$', dec: 2 },
  { code: 'NZD', zh: '紐幣', sym: 'NZ$', dec: 2 },
  { code: 'CAD', zh: '加幣', sym: 'C$', dec: 2 },
  { code: 'CHF', zh: '瑞士法郎', sym: 'CHF ', dec: 2 },
  { code: 'CZK', zh: '捷克克朗', sym: 'Kč ', dec: 2 },
  { code: 'TRY', zh: '土耳其里拉', sym: '₺', dec: 2 },
];

export const CUR_BY = Object.fromEntries(CURRENCIES.map((c) => [c.code, c]));

export function fmtMoney(amount, code) {
  if (amount == null || !Number.isFinite(amount)) return '—';
  const c = CUR_BY[code] || { sym: `${code} `, dec: 2 };
  return c.sym + new Intl.NumberFormat('zh-TW', { maximumFractionDigits: c.dec, minimumFractionDigits: 0 }).format(amount);
}

// AI 服務商與模型；模型清單外的 ID 可在設定選「其他」自行輸入
export const PROVIDERS = {
  gemini: {
    name: 'Google Gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyPlaceholder: 'AIza...',
    models: [
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite（預設，有免費額度，最快）' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash（有免費額度，辨識較準）' },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen（有免費額度，新一代）' },
    ],
  },
  openai: {
    name: 'OpenAI GPT',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyPlaceholder: 'sk-...',
    models: [
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol（預設，準確與費用平衡）' },
      { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra（最準，最貴）' },
      { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra（較快較省）' },
      { id: 'gpt-6-luna', label: 'GPT-6 Luna（最便宜）' },
    ],
  },
  anthropic: {
    name: 'Anthropic Claude',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    keyPlaceholder: 'sk-ant-...',
    models: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5（辨識最準）' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5（約一半費用）' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5（最便宜、最快）' },
    ],
  },
};
export const DEFAULT_PROVIDER = 'gemini';
