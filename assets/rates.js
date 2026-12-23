// 匯率：open.er-api.com（免金鑰、每日更新），以 TWD 為基準快取在 localStorage
import { ls } from './store.js';

const URL = 'https://open.er-api.com/v6/latest/TWD';
const MAX_AGE = 6 * 3600 * 1000;

let cache = ls.get('rates', null); // { rates: { JPY: 4.8, ... }（1 TWD 可換多少外幣）, updated, fetched }

export function ratesInfo() {
  return cache;
}

export async function refreshRates(force = false) {
  if (!force && cache && Date.now() - cache.fetched < MAX_AGE) return cache;
  const res = await fetch(URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(`匯率服務回應 ${res.status}`);
  const j = await res.json();
  if (j.result !== 'success' || !j.rates) throw new Error('匯率資料格式不正確');
  cache = { rates: j.rates, updated: j.time_last_update_unix * 1000, fetched: Date.now() };
  ls.set('rates', cache);
  return cache;
}

// 1 單位外幣 = ? TWD（自訂匯率優先）
export function twdPerUnit(code) {
  if (code === 'TWD') return 1;
  const custom = ls.get('customRates', {})[code];
  if (custom > 0) return custom;
  const r = cache?.rates?.[code];
  return r > 0 ? 1 / r : null;
}

export function isCustom(code) {
  return ls.get('customRates', {})[code] > 0;
}

export function setCustom(code, value) {
  const m = ls.get('customRates', {});
  if (value > 0) m[code] = value;
  else delete m[code];
  ls.set('customRates', m);
}

// 加計刷卡手續費（%）
export const feePct = () => Number(ls.get('fee', 0)) || 0;

export function toTWD(amount, code) {
  const r = twdPerUnit(code);
  if (r == null || amount == null || !Number.isFinite(amount)) return null;
  return amount * r * (code === 'TWD' ? 1 : 1 + feePct() / 100);
}

export function fromTWD(twd, code) {
  const r = twdPerUnit(code);
  if (r == null || !Number.isFinite(twd)) return null;
  return twd / r / (code === 'TWD' ? 1 : 1 + feePct() / 100);
}
