import { LANGS, LANG_BY, langOf, CURRENCIES, CUR_BY, fmtMoney, PROVIDERS, DEFAULT_PROVIDER } from './data.js';
import { ls, uid, photos } from './store.js';
import { translateMenu, translateReceipt, translatePhoto, translateNotes, testKey } from './ai.js';
import { receiptsHTML, receiptsText, photoHTML, photoText } from './docs.js';
import * as fx from './rates.js';
import { $, $$, esc, fmtDate, toast, fillSelect } from './ui.js';


const MAX_PHOTOS = 20;
const IMG_MAX = 1800;
const FOREIGN = CURRENCIES.filter((c) => c.code !== 'TWD');

// ---------- 狀態 ----------
const settings = Object.assign(
  { provider: DEFAULT_PROVIDER, keys: {}, models: {}, scanMode: 'menu', scanLang: 'auto', scanCur: 'auto', tab: 'scan', orderRid: '', fxCur: 'JPY' },
  ls.get('settings', {}),
);
// 舊版只有 Claude：apiKey／model 搬到 keys.anthropic／models.anthropic
if (settings.apiKey) { settings.keys.anthropic ||= settings.apiKey; settings.models.anthropic ||= settings.model; }
delete settings.apiKey;
delete settings.model;
// 還沒填過任何 Key（或服務商不存在）就用預設服務商
if (!PROVIDERS[settings.provider] || !Object.values(settings.keys).some(Boolean)) settings.provider = DEFAULT_PROVIDER;
for (const [id, p] of Object.entries(PROVIDERS)) settings.models[id] ||= p.models[0].id;
// 0.5：Gemini 預設改為 Flash-Lite；沿用舊預設 3.8 Flash 的設定一次性改過去
if (!settings.liteDefault) {
  if (settings.models.gemini === 'gemini-3.8-flash') settings.models.gemini = 'gemini-3.5-flash-lite';
  settings.liteDefault = true;
}
const saveSettings = () => ls.set('settings', settings);
// 目前使用的 AI 設定
const ai = () => ({ provider: settings.provider, apiKey: settings.keys[settings.provider] || '', model: settings.models[settings.provider] });

let restaurants = ls.get('restaurants', []);
const saveRests = () => { if (!ls.set('restaurants', restaurants)) toast('瀏覽器儲存空間不足，請刪除部分餐廳', true); };
let orders = ls.get('orders', {});
const saveOrders = () => ls.set('orders', orders);
let scan = ls.get('lastScan', null); // { data, lang, currency, at, savedTo }
const saveScan = () => (scan ? ls.set('lastScan', scan) : ls.del('lastScan'));
// 收據、告示・標示的最近一次結果：{ data, lang, currency, at }
const DOC_KEYS = { receipt: 'lastReceipt', photo: 'lastPhoto' };
const docs = { receipt: ls.get('lastReceipt', null), photo: ls.get('lastPhoto', null) };
const saveDoc = (m) => (docs[m] ? ls.set(DOC_KEYS[m], docs[m]) : ls.del(DOC_KEYS[m]));

// 翻譯分頁的三種模式
const MODES = {
  menu: { title: '菜單照片', hint: '同一家餐廳的多頁菜單可以一起加入。', btn: 'AI 翻譯菜單', lang: '菜單語言' },
  receipt: { title: '收據照片', hint: '可一次加入多張收據，長收據可以分段拍。', btn: 'AI 翻譯收據', lang: '收據語言' },
  photo: { title: '照片', hint: '告示、商品標示、藥品說明、票券、時刻表都可以。', btn: 'AI 翻譯照片', lang: '原文語言' },
};
const mode = () => (MODES[settings.scanMode] ? settings.scanMode : 'menu');
let scanPhotos = []; // [{ id, blob, url }]
let scanAbort = null;
let restId = null; // 餐廳詳細頁

const restById = (id) => restaurants.find((r) => r.id === id);
const orderOf = (rid) => (orders[rid] ||= { lines: {}, note: '', tr: '', trSrc: '' });

// ---------- 共用 ----------
const langOptions = () => LANGS.map((l) => [l.code, l.zh]);
const curOptions = () => FOREIGN.map((c) => [c.code, `${c.code} ${c.zh}`]);

function twdText(amount, cur) {
  const v = fx.toTWD(amount, cur);
  return v == null ? '' : `≈ ${fmtMoney(v, 'TWD')}`;
}

function groupItems(items) {
  const map = new Map();
  for (const it of items) {
    const key = `${it.category_zh || ''}|${it.category_original || ''}`;
    if (!map.has(key)) map.set(key, { zh: it.category_zh, orig: it.category_original, items: [] });
    map.get(key).items.push(it);
  }
  return [...map.values()];
}

function catHead(g) {
  if (!g.zh && !g.orig) return '';
  return `<h3 class="cat">${esc(g.zh || g.orig)}${g.zh && g.orig && g.orig !== g.zh ? `<small>${esc(g.orig)}</small>` : ''}</h3>`;
}

function itemInfo(it, cur, inlinePrice = false) {
  const tags = it.tags?.length ? `<div class="tags">${it.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : '';
  const orig = [it.name_original, it.variant_original].filter(Boolean).join(' ・ ');
  const price = inlinePrice
    ? `<div class="mi-orig"><b>${priceMain(it, cur)}</b> ${esc(it.price != null ? twdText(it.price, cur) : '')}</div>`
    : '';
  return `<div class="mi-main">
      <div class="mi-name">${esc(it.name_zh || it.name_original)}${it.variant_zh ? `<span class="var">${esc(it.variant_zh)}</span>` : ''}</div>
      ${orig && orig !== it.name_zh ? `<div class="mi-orig">${esc(orig)}</div>` : ''}
      ${it.description_zh ? `<div class="mi-desc">${esc(it.description_zh)}</div>` : ''}
      ${tags}${price}
    </div>`;
}

const priceMain = (it, cur) => (it.price != null ? esc(fmtMoney(it.price, cur)) : esc(it.price_text || '時價'));

function priceBlock(it, cur) {
  return `<div class="mi-price"><div class="p">${priceMain(it, cur)}</div><div class="t">${esc(it.price != null ? twdText(it.price, cur) : '')}</div></div>`;
}

function menuHTML(items, cur, rowFn) {
  if (!items.length) return '<div class="empty"><p>沒有品項。</p></div>';
  return groupItems(items).map((g) => `${catHead(g)}<div class="menu">${g.items.map((it) => rowFn(it, cur)).join('')}</div>`).join('');
}

// ---------- 分頁 ----------
function go(tab) {
  settings.tab = tab;
  saveSettings();
  $$('.tab').forEach((s) => { s.hidden = s.dataset.tab !== tab; });
  $$('.tabbar [data-go]').forEach((b) => {
    if (b.dataset.go === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  if (tab === 'rest') renderRest();
  if (tab === 'order') renderOrder();
  if (tab === 'fx') renderFx();
  updateOrderBar();
  window.scrollTo({ top: 0 });
}

// ---------- 翻譯：照片 ----------
function loadImg(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('無法讀取這張圖片（格式不支援）'));
    img.src = URL.createObjectURL(file);
  });
}

async function prepImage(file) {
  let src;
  try { src = await createImageBitmap(file); } catch { src = await loadImg(file); }
  const w0 = src.naturalWidth || src.width;
  const h0 = src.naturalHeight || src.height;
  const s = Math.min(1, IMG_MAX / Math.max(w0, h0));
  const cv = document.createElement('canvas');
  cv.width = Math.round(w0 * s);
  cv.height = Math.round(h0 * s);
  cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
  src.close?.();
  return new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error('圖片轉檔失敗'))), 'image/jpeg', 0.85));
}

async function addFiles(files) {
  const imgs = [...files].filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
  if (!imgs.length) return;
  let added = 0;
  for (const f of imgs) {
    if (scanPhotos.length >= MAX_PHOTOS) { toast(`一次最多 ${MAX_PHOTOS} 張，請分批翻譯`, true); break; }
    try {
      const blob = await prepImage(f);
      scanPhotos.push({ id: uid('p'), blob, url: URL.createObjectURL(blob) });
      added++;
    } catch (e) {
      toast(e.message, true);
    }
  }
  if (added) {
    renderPhotos();
    persistScanPhotos();
  }
}

const persistScanPhotos = () => photos.set('__scan', scanPhotos.map((p) => p.blob));

function renderPhotos() {
  $('#photoGrid').innerHTML = scanPhotos.map((p, i) => `
    <div class="thumb" data-pid="${p.id}">
      <img src="${p.url}" alt="菜單照片 ${i + 1}" data-view="${p.url}">
      <button class="x" type="button" data-del-photo="${p.id}" aria-label="移除">✕</button>
      <span class="n">${i + 1}</span>
    </div>`).join('');
  $('#photoCount').textContent = scanPhotos.length;
  $('#btnClearPhotos').hidden = !scanPhotos.length;
  const btn = MODES[mode()].btn;
  $('#btnTranslate').textContent = scanPhotos.length ? `${btn}（${scanPhotos.length} 張）` : btn;
}

function applyMode() {
  const m = MODES[mode()];
  $$('input[name=scanMode]').forEach((r) => { r.checked = r.value === mode(); });
  $('#photoTitle').textContent = m.title;
  $('#photoHint').textContent = `${m.hint}電腦可直接拖曳圖片或 Ctrl+V 貼上。`;
  $('#scanLangLabel').textContent = m.lang;
  $('#scanError').hidden = true;
  renderPhotos();
  renderScan();
  renderDoc();
}

function renderDoc() {
  const m = mode();
  const d = m !== 'menu' ? docs[m] : null;
  $('#docResult').hidden = !d;
  if (!d) return;
  if (m === 'receipt') {
    const n = d.data.receipts?.length || 0;
    $('#docTitle').textContent = n > 1 ? `收據翻譯（${n} 張）` : '收據翻譯';
    $('#docBody').innerHTML = receiptsHTML(d.data, d.currency);
  } else {
    $('#docTitle').textContent = '照片翻譯';
    $('#docBody').innerHTML = photoHTML(d.data, d.currency);
  }
  $('#docMeta').textContent = [langOf(d.lang).zh, fmtDate(d.at)].join('・');
  fillSelect($('#docCur'), curOptions(), d.currency);
}

// 收據、告示・標示：翻譯後決定幣別（使用者指定 > AI 判斷 > 語言預設）
function docCurrency(detected, lang) {
  if (settings.scanCur !== 'auto') return settings.scanCur;
  return CUR_BY[detected] && detected !== 'TWD' ? detected : langOf(lang).cur;
}

function viewPhoto(url) {
  $('#viewerImg').src = url;
  $('#dlgPhoto').showModal();
}

// ---------- 翻譯：AI ----------
function setBusy(on, text = '') {
  $('#scanProgress').hidden = !on;
  $('#btnTranslate').disabled = on;
  if (text) $('#scanStatus').textContent = text;
}

async function doTranslate() {
  if (!ai().apiKey) { openSettings(); toast('請先填入 API Key'); return; }
  if (!scanPhotos.length) { toast('請先拍照或從相簿加入照片'); return; }
  const m = mode();
  scanAbort = new AbortController();
  const t0 = Date.now();
  let chars = 0;
  let note = '';
  const tick = () => {
    const sec = Math.round((Date.now() - t0) / 1000);
    $('#scanStatus').textContent = chars ? `AI 翻譯中… 已產生 ${chars.toLocaleString()} 字（${sec} 秒）` : `${note || 'AI 正在看照片…'}（${sec} 秒）`;
  };
  $('#scanError').hidden = true;
  previewAt = 0;
  previewShown = false;
  setBusy(true);
  tick();
  const timer = setInterval(tick, 1000);
  try {
    if (m !== 'menu') {
      const fn = m === 'receipt' ? translateReceipt : translatePhoto;
      const data = await fn({
        ...ai(),
        blobs: scanPhotos.map((p) => p.blob),
        lang: settings.scanLang,
        currency: settings.scanCur,
        signal: scanAbort.signal,
        onProgress: (n) => { chars = n; },
        onStatus: (s) => { note = s; tick(); },
      });
      const lang = settings.scanLang !== 'auto' ? settings.scanLang : (LANG_BY[data.language] ? data.language : 'en');
      const detected = m === 'receipt' ? data.receipts?.find((r) => r.currency)?.currency : data.currency;
      docs[m] = { data, lang, currency: docCurrency(detected, lang), at: Date.now() };
      saveDoc(m);
      renderDoc();
      $('#docResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
      const n = m === 'receipt' ? data.receipts?.length || 0 : (data.blocks?.length || 0) + (data.highlights?.length || 0);
      toast(n ? '翻譯完成' : '沒有辨識出內容，請確認照片', !n);
      return;
    }
    const data = await translateMenu({
      ...ai(),
      blobs: scanPhotos.map((p) => p.blob),
      lang: settings.scanLang,
      currency: settings.scanCur,
      signal: scanAbort.signal,
      onProgress: (n) => { chars = n; },
      onStatus: (s) => { note = s; tick(); },
      onPartial: (items, text) => renderPreview(items, text),
    });
    const lang = settings.scanLang !== 'auto' ? settings.scanLang : (LANG_BY[data.language] ? data.language : 'en');
    const currency = settings.scanCur !== 'auto' ? settings.scanCur
      : CUR_BY[data.currency] && data.currency !== 'TWD' ? data.currency : langOf(lang).cur;
    scan = { data, lang, currency, at: Date.now(), model: ai().model, photoCount: scanPhotos.length };
    saveScan();
    renderScan();
    if (!previewShown) $('#scanResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast(data.items.length ? `翻譯完成，共 ${data.items.length} 項` : '沒有找到菜單品項，請確認照片', !data.items.length);
  } catch (e) {
    if (!e.aborted) {
      // 錯誤訊息留在畫面上，方便看完整內容
      $('#scanError').textContent = `翻譯失敗：${e.message}`;
      $('#scanError').hidden = false;
    }
  } finally {
    clearInterval(timer);
    scanAbort = null;
    setBusy(false);
    renderScan(); // 失敗或取消時，還原成上一次的結果
  }
}

// 串流中：先列出已翻好的品項（約每 0.4 秒更新一次）
let previewAt = 0;
let previewShown = false;
function renderPreview(items, text) {
  if (!items.length || Date.now() - previewAt < 400) return;
  previewAt = Date.now();
  const guess = /"currency"\s*:\s*"([A-Z]{3})"/.exec(text)?.[1];
  const cur = settings.scanCur !== 'auto' ? settings.scanCur
    : CUR_BY[guess] && guess !== 'TWD' ? guess : langOf(settings.scanLang === 'auto' ? 'en' : settings.scanLang).cur;
  const name = /"restaurant_name"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1];
  $('#scanResult').hidden = false;
  $('#resName').textContent = name ? `${name}（翻譯中…）` : '翻譯中…';
  $('#resMeta').textContent = `已翻出 ${items.length} 項，其餘陸續出現`;
  $('#resNotes').hidden = true;
  $('#btnSave').disabled = true;
  $('#btnDiscard').disabled = true;
  fillSelect($('#resCur'), curOptions(), cur);
  $('#resItems').innerHTML = menuHTML(items, cur, (it, c) => `<div class="mi">${itemInfo(it, c)}${priceBlock(it, c)}</div>`);
  if (!previewShown) {
    previewShown = true;
    $('#scanResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function renderScan() {
  $('#btnSave').disabled = false;
  $('#btnDiscard').disabled = false;
  $('#scanResult').hidden = !scan || mode() !== 'menu';
  if (!scan || mode() !== 'menu') return;
  const { data, lang, currency } = scan;
  $('#resName').textContent = data.restaurant_name || '（未辨識出店名）';
  const meta = [langOf(lang).zh, `${data.items.length} 項`, fmtDate(scan.at)];
  if (CUR_BY[data.currency] && data.currency !== currency) meta.push(`AI 判斷幣別為 ${data.currency}`);
  if (scan.savedTo && restById(scan.savedTo)) meta.push(`已存到「${restById(scan.savedTo).name}」`);
  $('#resMeta').textContent = meta.join('・');
  const notes = [data.notes_zh, data.extra_percent ? `價格另加 ${data.extra_percent}%（服務費／稅）` : ''].filter(Boolean).join('\n');
  $('#resNotes').hidden = !notes;
  $('#resNotes').textContent = notes;
  fillSelect($('#resCur'), curOptions(), currency);
  $('#resItems').innerHTML = menuHTML(data.items, currency, (it, cur) => `<div class="mi">${itemInfo(it, cur)}${priceBlock(it, cur)}</div>`);
}

// ---------- 存成餐廳 ----------
const normItem = (it) => ({
  id: uid('i'),
  category_zh: it.category_zh || '',
  category_original: it.category_original || '',
  name_zh: it.name_zh || '',
  name_original: it.name_original || '',
  variant_zh: it.variant_zh || '',
  variant_original: it.variant_original || '',
  description_zh: it.description_zh || '',
  price: Number.isFinite(it.price) ? it.price : null,
  price_text: it.price_text || '',
  tags: Array.isArray(it.tags) ? it.tags.filter(Boolean) : [],
});

function openSave() {
  if (!scan) return;
  $('#saveName').value = scan.data.restaurant_name || '';
  $('#saveMemo').value = '';
  fillSelect($('#saveTarget'), restaurants.map((r) => [r.id, r.name]), scan.savedTo && restById(scan.savedTo) ? scan.savedTo : null);
  const appendRadio = $('input[name=saveMode][value=append]');
  appendRadio.disabled = !restaurants.length;
  $('input[name=saveMode][value=new]').checked = true;
  syncSaveMode();
  $('#dlgSave').returnValue = '';
  $('#dlgSave').showModal();
}

function syncSaveMode() {
  const mode = $('input[name=saveMode]:checked').value;
  $('#saveNew').hidden = mode !== 'new';
  $('#saveAppend').hidden = mode !== 'append';
}

async function doSave() {
  const mode = $('input[name=saveMode]:checked').value;
  const items = scan.data.items.map(normItem);
  let r;
  if (mode === 'append') {
    r = restById($('#saveTarget').value);
    if (!r) return;
    r.items.push(...items);
    if (scan.data.notes_zh && !(r.notes || '').includes(scan.data.notes_zh)) r.notes = [r.notes, scan.data.notes_zh].filter(Boolean).join('\n');
    r.updatedAt = Date.now();
  } else {
    r = {
      id: uid('r'),
      name: $('#saveName').value.trim() || scan.data.restaurant_name || `餐廳 ${restaurants.length + 1}`,
      nameOriginal: scan.data.restaurant_name || '',
      memo: $('#saveMemo').value.trim(),
      lang: scan.lang,
      currency: scan.currency,
      extraPct: scan.data.extra_percent || 0,
      notes: scan.data.notes_zh || '',
      items,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    restaurants.unshift(r);
  }
  saveRests();
  if (scanPhotos.length) {
    const old = await photos.get(r.id);
    await photos.set(r.id, [...old, ...scanPhotos.map((p) => p.blob)]);
  }
  scan.savedTo = r.id;
  saveScan();
  renderScan();
  toast(`已存到「${r.name}」`);
  restId = r.id;
  go('rest');
}

// ---------- 餐廳 ----------
function renderRest() {
  const r = restId && restById(restId);
  $('#restListView').hidden = !!r;
  $('#restDetail').hidden = !r;
  if (r) renderRestDetail(r);
  else renderRestList();
}

function renderRestList() {
  $('#restCount').textContent = restaurants.length;
  $('#restEmpty').hidden = restaurants.length > 0;
  $('#restList').innerHTML = restaurants.map((r) => {
    const n = Object.values(orders[r.id]?.lines || {}).reduce((a, l) => a + l.qty, 0);
    return `<button class="card rest" type="button" data-rid="${r.id}">
      <h2>${esc(r.name)}${n ? ` <span class="count">點了 ${n}</span>` : ''}</h2>
      ${r.nameOriginal && r.nameOriginal !== r.name ? `<div class="meta">${esc(r.nameOriginal)}</div>` : ''}
      <div class="meta">${esc(langOf(r.lang).zh)}・${esc(r.currency)}・${r.items.length} 項・${esc(fmtDate(r.updatedAt))}</div>
      ${r.memo ? `<div class="meta">${esc(r.memo)}</div>` : ''}
    </button>`;
  }).join('');
}

function renderRestDetail(r) {
  const el = $('#restDetail');
  el.innerHTML = `
    <div class="detail-head">
      <button class="icon-btn" type="button" data-act="back" aria-label="返回">←</button>
      <h2>${esc(r.name)}</h2>
    </div>
    <div class="card">
      <div class="grid2">
        <label class="field"><span>餐廳名稱</span><input data-f="name" value="${esc(r.name)}"></label>
        <label class="field"><span>原文店名</span><input data-f="nameOriginal" value="${esc(r.nameOriginal)}"></label>
        <label class="field"><span>菜單語言（點餐單用）</span><select data-f="lang"></select></label>
        <label class="field"><span>幣別</span><select data-f="currency"></select></label>
        <label class="field"><span>價格另加 %（服務費／稅）</span><input data-f="extraPct" inputmode="decimal" value="${r.extraPct || ''}" placeholder="0"></label>
        <label class="field"><span>備註</span><input data-f="memo" value="${esc(r.memo)}" placeholder="地點、營業時間…"></label>
      </div>
      ${r.notes ? `<p class="notes">${esc(r.notes)}</p>` : ''}
      <div class="photos" id="restPhotos"></div>
      <div class="row">
        <button class="btn primary" type="button" data-act="order">開始點餐</button>
        <button class="btn" type="button" data-act="add-item">新增品項</button>
      </div>
    </div>
    <div id="restMenu">${menuHTML(r.items, r.currency, (it, cur) => `
      <div class="mi" data-iid="${it.id}">${itemInfo(it, cur)}${priceBlock(it, cur)}
        <div class="mi-actions"><button class="link" type="button" data-act="edit-item" data-iid="${it.id}">編輯</button></div>
      </div>`)}</div>
    <div class="row end"><button class="link danger" type="button" data-act="del-rest">刪除這家餐廳</button></div>`;
  fillSelect($('[data-f=lang]', el), langOptions(), r.lang);
  fillSelect($('[data-f=currency]', el), curOptions(), r.currency);
  photos.get(r.id).then((blobs) => {
    if (restId !== r.id) return;
    const grid = $('#restPhotos');
    if (!grid) return;
    grid.innerHTML = blobs.map((b, i) => {
      const u = URL.createObjectURL(b);
      return `<div class="thumb"><img src="${u}" alt="菜單照片 ${i + 1}" data-view="${u}"><span class="n">${i + 1}</span></div>`;
    }).join('');
  });
}

function onRestField(e) {
  const f = e.target.dataset.f;
  const r = restById(restId);
  if (!f || !r) return;
  let v = e.target.value.trim();
  if (f === 'extraPct') v = Math.max(0, parseFloat(v) || 0);
  if (f === 'name' && !v) { e.target.value = r.name; return; }
  r[f] = v;
  r.updatedAt = Date.now();
  saveRests();
  if (f === 'name') $('#restDetail h2').textContent = v;
  if (f === 'currency') renderRestDetail(r);
  if (f === 'lang') {
    // 語言改了，舊的備註翻譯作廢
    const o = orders[r.id];
    if (o) { [o, ...Object.values(o.lines)].forEach((l) => { l.trSrc = ''; l.tr = ''; }); saveOrders(); }
  }
}

function deleteRest(r) {
  if (!confirm(`刪除「${r.name}」？菜單、照片與點餐內容都會刪除。`)) return;
  restaurants = restaurants.filter((x) => x.id !== r.id);
  delete orders[r.id];
  saveRests();
  saveOrders();
  photos.del(r.id);
  if (settings.orderRid === r.id) { settings.orderRid = ''; saveSettings(); }
  restId = null;
  renderRest();
  updateBadge();
  toast('已刪除');
}

// ---------- 編輯品項 ----------
let editing = null; // { rid, iid }

function openItem(rid, iid) {
  const r = restById(rid);
  if (!r) return;
  editing = { rid, iid };
  const it = iid ? r.items.find((x) => x.id === iid) : null;
  const f = $('#itemForm');
  $('#itemTitle').textContent = it ? '編輯品項' : '新增品項';
  $('#btnItemDel').hidden = !it;
  for (const k of ['name_zh', 'name_original', 'variant_zh', 'variant_original', 'category_zh', 'description_zh']) f.elements[k].value = it?.[k] || '';
  f.elements.price.value = it?.price ?? '';
  f.elements.tags.value = (it?.tags || []).join(', ');
  $('#catList').innerHTML = [...new Set(r.items.map((x) => x.category_zh).filter(Boolean))].map((c) => `<option value="${esc(c)}">`).join('');
  $('#dlgItem').returnValue = '';
  $('#dlgItem').showModal();
}

function closeItem(result) {
  if (!editing) return;
  const r = restById(editing.rid);
  const f = $('#itemForm');
  const idx = r ? r.items.findIndex((x) => x.id === editing.iid) : -1;
  if (r && result === 'delete' && idx >= 0) {
    r.items.splice(idx, 1);
    if (orders[r.id]) delete orders[r.id].lines[editing.iid];
    saveOrders();
  } else if (r && result === 'ok') {
    const v = (k) => f.elements[k].value.trim();
    if (!v('name_zh') && !v('name_original')) { toast('請輸入品項名稱', true); editing = null; return; }
    const priceNum = parseFloat(v('price').replace(/,/g, ''));
    const base = idx >= 0 ? r.items[idx] : { id: uid('i'), category_original: '', price_text: '' };
    const cat = v('category_zh');
    const item = {
      ...base,
      name_zh: v('name_zh'),
      name_original: v('name_original'),
      variant_zh: v('variant_zh'),
      variant_original: v('variant_original'),
      category_zh: cat,
      category_original: cat === base.category_zh ? base.category_original : (r.items.find((x) => x.category_zh === cat)?.category_original || ''),
      description_zh: v('description_zh'),
      price: Number.isFinite(priceNum) ? priceNum : null,
      tags: v('tags').split(/[,，、]/).map((s) => s.trim()).filter(Boolean),
    };
    if (idx >= 0) r.items[idx] = item;
    else {
      // 放在同分類最後一項之後
      let at = -1;
      r.items.forEach((x, i) => { if (x.category_zh === cat) at = i; });
      r.items.splice(at >= 0 ? at + 1 : r.items.length, 0, item);
    }
  } else {
    editing = null;
    return;
  }
  r.updatedAt = Date.now();
  saveRests();
  editing = null;
  if (!$('#tab-rest').hidden) renderRestDetail(r);
  if (!$('#tab-order').hidden) renderOrder();
  updateBadge();
}

// ---------- 點餐 ----------
const curRest = () => restById(settings.orderRid);

function calcOrder(r) {
  const o = orderOf(r.id);
  let count = 0;
  let sub = 0;
  let unpriced = 0;
  for (const it of r.items) {
    const l = o.lines[it.id];
    if (!l?.qty) continue;
    count += l.qty;
    if (it.price != null) sub += it.price * l.qty;
    else unpriced += l.qty;
  }
  const extra = (sub * (r.extraPct || 0)) / 100;
  return { count, sub, extra, total: sub + extra, unpriced };
}

function renderOrder() {
  fillSelect($('#orderRest'), [['', restaurants.length ? '— 選擇餐廳 —' : '（尚無餐廳）'], ...restaurants.map((r) => [r.id, r.name])], settings.orderRid);
  const r = curRest();
  $('#orderEmpty').hidden = !!r;
  $('#orderNoteCard').hidden = !r;
  $('#orderFilter').hidden = !r;
  if (!r) {
    $('#orderMenu').innerHTML = '';
    updateOrderBar();
    return;
  }
  const o = orderOf(r.id);
  $('#orderMenu').innerHTML = menuHTML(r.items, r.currency, (it, cur) => {
    const l = o.lines[it.id];
    const q = l?.qty || 0;
    const search = [it.name_zh, it.name_original, it.variant_zh, it.variant_original, it.category_zh, it.description_zh, ...(it.tags || [])].join(' ').toLowerCase();
    return `<div class="mi mi-order${q ? ' on' : ''}" data-iid="${it.id}" data-search="${esc(search)}">
      <div class="mi-top">
        ${itemInfo(it, cur, true)}
        <div class="stepper">
          <button class="minus" type="button" data-act="dec" aria-label="減少">−</button>
          <span class="q">${q}</span>
          <button class="plus" type="button" data-act="inc" aria-label="增加">+</button>
        </div>
      </div>
      <div class="mi-note" ${q ? '' : 'hidden'}>
        <input class="note-in" data-note="${it.id}" value="${esc(l?.note || '')}" placeholder="備註（寫中文，會自動翻譯）例如：不要香菜">
        <p class="tr" data-tr="${it.id}"></p>
      </div>
    </div>`;
  });
  $('#orderNote').value = o.note || '';
  [...Object.keys(o.lines), '__order'].forEach(updateTrEl);
  applyFilter();
  updateOrderBar();
}

function applyFilter() {
  const q = $('#orderFilter').value.trim().toLowerCase();
  $$('#orderMenu .mi-order').forEach((row) => { row.hidden = !!q && !row.dataset.search.includes(q); });
  $$('#orderMenu .menu').forEach((m) => {
    const any = $$('.mi-order', m).some((row) => !row.hidden);
    m.hidden = !any;
    const h = m.previousElementSibling;
    if (h?.classList.contains('cat')) h.hidden = !any;
  });
}

function changeQty(iid, delta) {
  const r = curRest();
  if (!r) return;
  const o = orderOf(r.id);
  const l = (o.lines[iid] ||= { qty: 0, note: '', tr: '', trSrc: '' });
  l.qty = Math.max(0, l.qty + delta);
  if (!l.qty) delete o.lines[iid];
  saveOrders();
  const row = $(`#orderMenu .mi-order[data-iid="${iid}"]`);
  if (row) {
    const q = o.lines[iid]?.qty || 0;
    row.classList.toggle('on', q > 0);
    $('.q', row).textContent = q;
    $('.mi-note', row).hidden = !q;
    if (!q) { $('.note-in', row).value = ''; updateTrEl(iid); }
  }
  updateOrderBar();
}

function updateOrderBar() {
  const r = curRest();
  const show = !$('#tab-order').hidden && !!r;
  $('#orderBar').hidden = !show;
  document.body.classList.toggle('has-orderbar', show);
  updateBadge();
  if (!show) return;
  const { count, total, unpriced } = calcOrder(r);
  $('#sumMain').textContent = count ? `${fmtMoney(total, r.currency)} ${twdText(total, r.currency)}` : '尚未點餐';
  const sub = [`${count} 份`];
  if (r.extraPct && count) sub.push(`含另加 ${r.extraPct}%`);
  if (unpriced) sub.push(`${unpriced} 份時價未計`);
  $('#sumSub').textContent = sub.join('・');
  $('#btnWaiter').disabled = !count;
  $('#btnClearOrder').hidden = !count && !orderOf(r.id).note;
}

function updateBadge() {
  const r = curRest();
  const n = r ? calcOrder(r).count : 0;
  $('#orderBadge').hidden = !n;
  $('#orderBadge').textContent = n;
}

// ---- 備註翻譯 ----
const trTimers = {};
const lineOf = (r, key) => { const o = orderOf(r.id); return key === '__order' ? o : o.lines[key]; };
const needsTr = (l) => !!l && !!l.note?.trim() && l.trSrc !== l.note.trim();

function updateTrEl(key) {
  const el = $(`[data-tr="${key}"]`);
  const r = curRest();
  if (!el || !r) return;
  const l = lineOf(r, key);
  const note = l?.note?.trim();
  el.classList.remove('pending');
  if (!note) { el.textContent = ''; return; }
  if (l.trSrc === note) { el.textContent = `→ ${l.tr}`; return; }
  el.classList.add('pending');
  el.textContent = ai().apiKey ? '翻譯中…' : '（未設定 API Key，無法翻譯）';
}

function onNoteInput(key, value) {
  const r = curRest();
  if (!r) return;
  const l = lineOf(r, key);
  if (!l) return;
  l.note = value;
  saveOrders();
  updateTrEl(key);
  clearTimeout(trTimers[key]);
  if (needsTr(l) && ai().apiKey) trTimers[key] = setTimeout(() => runTr([key]).catch((e) => toast(e.message, true)), 1000);
}

async function runTr(keys) {
  const r = curRest();
  if (!r || !ai().apiKey) return;
  const targets = keys.map((k) => ({ k, l: lineOf(r, k) })).filter((t) => needsTr(t.l));
  if (!targets.length) return;
  const texts = targets.map((t) => t.l.note.trim());
  const out = await translateNotes({ ...ai(), texts, lang: r.lang });
  targets.forEach((t, i) => { t.l.tr = out[i]; t.l.trSrc = texts[i]; });
  saveOrders();
  targets.forEach((t) => updateTrEl(t.k));
}

// ---- 給店員看 ----
async function openWaiter() {
  const r = curRest();
  if (!r) return;
  const o = orderOf(r.id);
  const keys = [...Object.keys(o.lines), '__order'].filter((k) => needsTr(lineOf(r, k)));
  if (keys.length && ai().apiKey) {
    const btn = $('#btnWaiter');
    btn.disabled = true;
    btn.textContent = '翻譯備註中…';
    keys.forEach((k) => clearTimeout(trTimers[k]));
    try {
      await runTr(keys);
    } catch (e) {
      toast(`備註翻譯失敗，先以中文顯示：${e.message}`, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '出示點餐單';
    }
  }
  const L = langOf(r.lang);
  const { total, extra, unpriced } = calcOrder(r);
  const noteText = (l) => (l.note?.trim() ? (l.trSrc === l.note.trim() && l.tr ? l.tr : l.note.trim()) : '');
  const lines = r.items.filter((it) => o.lines[it.id]?.qty).map((it) => {
    const l = o.lines[it.id];
    const name = [it.name_original || it.name_zh, it.variant_original || it.variant_zh].filter(Boolean).join(' ');
    const zh = [it.name_zh, it.variant_zh].filter(Boolean).join(' ') + (l.note?.trim() ? `・${l.note.trim()}` : '');
    const nt = noteText(l);
    return `<div class="wl">
      <div class="wl-q">×${l.qty}</div>
      <div class="wl-main">
        <div class="wl-name">${esc(name)}</div>
        ${nt ? `<div class="wl-note">${esc(L.ph.note)}：${esc(nt)}</div>` : ''}
        <div class="wl-zh">${esc(zh)}</div>
      </div>
      <div class="wl-price">${it.price != null ? esc(fmtMoney(it.price * l.qty, r.currency)) : esc(it.price_text || '')}</div>
    </div>`;
  }).join('');
  const on = noteText(o);
  $('#waiterBody').innerHTML = `
    <p class="w-hint">已翻成${esc(L.zh)}，把手機拿給店員看就可以了</p>
    <h2>${esc(L.ph.order)}</h2>
    <p class="rname">${esc(r.nameOriginal || r.name)}</p>
    ${lines}
    ${on ? `<div class="w-onote">${esc(on)}<div class="wl-zh">${esc(o.note.trim())}</div></div>` : ''}
    <div class="w-total">
      <span>${esc(L.ph.total)}${extra ? `<small>${esc(L.ph.extra)} ${r.extraPct}%</small>` : ''}</span>
      <span style="text-align:right">${esc(fmtMoney(total, r.currency))}<small>${esc(twdText(total, r.currency))}${unpriced ? `・${unpriced} 份時價未計` : ''}</small></span>
    </div>`;
  $('#dlgWaiter').showModal();
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* 不支援就算了 */ }
}
let wakeLock = null;

// ---------- 匯率 ----------
function parseAmount(s) {
  s = String(s).replace(/,/g, '').replace(/[×xX]/g, '*').replace(/÷/g, '/').trim();
  if (!s) return null;
  if (!/^[\d.+\-*/()\s]+$/.test(s)) return null;
  // 簡易四則運算（方便加總帳單），不使用 eval
  let i = 0;
  const peek = () => { while (s[i] === ' ') i++; return s[i]; };
  const num = () => {
    if (peek() === '(') { i++; const v = expr(); if (peek() === ')') i++; return v; }
    if (peek() === '-') { i++; return -num(); }
    const m = /^\d*\.?\d+|^\d+\.?/.exec(s.slice(i));
    if (!m) throw new Error();
    i += m[0].length;
    return parseFloat(m[0]);
  };
  const term = () => {
    let v = num();
    for (let c = peek(); c === '*' || c === '/'; c = peek()) { i++; v = c === '*' ? v * num() : v / num(); }
    return v;
  };
  const expr = () => {
    let v = term();
    for (let c = peek(); c === '+' || c === '-'; c = peek()) { i++; v = c === '+' ? v + term() : v - term(); }
    return v;
  };
  try {
    const v = expr();
    return peek() === undefined && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

const fmtNum = (v, code) => (v == null ? '' : new Intl.NumberFormat('en-US', { maximumFractionDigits: CUR_BY[code]?.dec ?? 2, useGrouping: true }).format(v));
let fxLast = 'amount';

function renderFx() {
  const cur = settings.fxCur;
  fillSelect($('#fxCur'), curOptions(), cur);
  const per = fx.twdPerUnit(cur);
  const info = fx.ratesInfo();
  const fee = fx.feePct();
  $('#fxRateLine').textContent = per
    ? `1 ${cur} = ${per.toPrecision(4)} TWD・1 TWD = ${(1 / per).toPrecision(4)} ${cur}${fx.isCustom(cur) ? '（自訂）' : ''}${fee ? `・另加手續費 ${fee}%` : ''}`
    : '尚未取得匯率，請連上網路後按「更新匯率」';
  $('#fxUpdated').textContent = info ? `資料時間 ${fmtDate(info.updated)}` : '';
  $('#fxCustomLabel').textContent = `1 ${cur} = ? 台幣`;
  $('#fxCustom').value = fx.isCustom(cur) ? ls.get('customRates', {})[cur] : '';
  $('#fxFee').value = fee || '';
  calcFx();
  // 速查表
  const rows = [];
  if (per) {
    const perTwd = 1 / per;
    const scale = 10 ** Math.max(0, Math.floor(Math.log10(perTwd)));
    for (const m of [1, 5, 10, 50, 100, 500, 1000, 5000, 10000]) {
      const a = m * scale;
      rows.push(`<tr><td>${esc(fmtMoney(a, cur))}</td><td>${esc(fmtMoney(fx.toTWD(a, cur), 'TWD'))}</td></tr>`);
    }
  }
  $('#fxTable').innerHTML = rows.join('');
}

function calcFx() {
  const cur = settings.fxCur;
  if (fxLast === 'amount') {
    const a = parseAmount($('#fxAmount').value);
    $('#fxTwd').value = a == null ? '' : fmtNum(fx.toTWD(a, cur), 'TWD');
  } else {
    const t = parseAmount($('#fxTwd').value);
    $('#fxAmount').value = t == null ? '' : fmtNum(fx.fromTWD(t, cur), cur);
  }
}

async function loadRates(force) {
  try {
    await fx.refreshRates(force);
    if (force) toast('匯率已更新');
    rerenderPrices();
  } catch (e) {
    if (force || !fx.ratesInfo()) toast(`無法取得匯率：${e.message}`, true);
  }
}

function rerenderPrices() {
  if (scan) renderScan();
  renderDoc();
  if (!$('#tab-rest').hidden) renderRest();
  if (!$('#tab-order').hidden) renderOrder();
  if (!$('#tab-fx').hidden) renderFx();
}

// ---------- 設定 ----------
function openSettings() {
  fillSelect($('#setProvider'), Object.entries(PROVIDERS).map(([id, p]) => [id, p.name]), settings.provider);
  $('#setKey').type = 'password';
  $('#btnShowKey').textContent = '顯示';
  fillProviderFields();
  $('#dlgSettings').showModal();
}

// 依目前服務商填入 Key、模型欄位
function fillProviderFields() {
  const p = PROVIDERS[settings.provider];
  const model = settings.models[settings.provider];
  const known = p.models.some((m) => m.id === model);
  $('#setKeyLabel').textContent = `${p.name} API Key`;
  $('#setKey').placeholder = p.keyPlaceholder;
  $('#setKey').value = settings.keys[settings.provider] || '';
  $('#setKeyLink').href = p.keyUrl;
  $('#setKeyLink').textContent = `${p.name} 的 API Key 頁面`;
  fillSelect($('#setModel'), [...p.models.map((m) => [m.id, m.label]), ['__custom', '其他（自行輸入模型 ID）']], known ? model : '__custom');
  $('#setModelCustomWrap').hidden = known;
  $('#setModelCustom').value = known ? '' : model;
  $('#setModelCustom').placeholder = `例如 ${p.models[0].id}`;
  $('#testMsg').textContent = '';
}

function readSettingsForm() {
  settings.keys[settings.provider] = $('#setKey').value.trim();
  const sel = $('#setModel').value;
  const custom = $('#setModelCustom').value.trim();
  if (sel !== '__custom') settings.models[settings.provider] = sel;
  else if (custom) settings.models[settings.provider] = custom;
  saveSettings();
  syncKeyNotice();
}

function syncKeyNotice() {
  $('#keyNotice').hidden = !!ai().apiKey;
  $('#keyNoticeText').textContent = `尚未設定 ${PROVIDERS[settings.provider].name} 的 API Key，翻譯功能需要它。`;
}

function exportData() {
  const blob = new Blob([JSON.stringify({ app: 'travel-kit', exportedAt: new Date().toISOString(), restaurants }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `menu-restaurants-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importData(file) {
  try {
    const j = JSON.parse(await file.text());
    const list = Array.isArray(j) ? j : j.restaurants;
    if (!Array.isArray(list)) throw new Error('檔案格式不正確');
    let n = 0;
    for (const r of list) {
      if (!r?.id || !r.name || !Array.isArray(r.items)) continue;
      const i = restaurants.findIndex((x) => x.id === r.id);
      if (i >= 0) restaurants[i] = r;
      else restaurants.push(r);
      n++;
    }
    saveRests();
    toast(`已匯入 ${n} 家餐廳`);
    if (!$('#tab-rest').hidden) renderRest();
  } catch (e) {
    toast(`匯入失敗：${e.message}`, true);
  }
}

// ---------- 事件 ----------
function bind() {
  $$('.tabbar [data-go]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.go === 'rest' && settings.tab === 'rest') restId = null;
    go(b.dataset.go);
  }));
  $('#btnSettings').addEventListener('click', openSettings);
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-open-settings]')) openSettings();
    const v = e.target.closest('[data-view]');
    if (v) viewPhoto(v.dataset.view);
  });

  // 照片
  $('#inCamera').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  $('#inGallery').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  $('#photoGrid').addEventListener('click', (e) => {
    const id = e.target.closest('[data-del-photo]')?.dataset.delPhoto;
    if (!id) return;
    const p = scanPhotos.find((x) => x.id === id);
    if (p) URL.revokeObjectURL(p.url);
    scanPhotos = scanPhotos.filter((x) => x.id !== id);
    renderPhotos();
    persistScanPhotos();
  });
  $('#btnClearPhotos').addEventListener('click', () => {
    scanPhotos.forEach((p) => URL.revokeObjectURL(p.url));
    scanPhotos = [];
    renderPhotos();
    photos.del('__scan');
  });
  document.addEventListener('paste', (e) => {
    if (settings.tab !== 'scan') return;
    const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
  let dragDepth = 0;
  document.addEventListener('dragenter', (e) => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    dragDepth++;
    $('#drop').hidden = false;
  });
  document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('#drop').hidden = true;
    if (e.dataTransfer.files.length) { go('scan'); addFiles(e.dataTransfer.files); }
  });

  // 翻譯
  $('#scanLang').addEventListener('change', (e) => {
    settings.scanLang = e.target.value;
    if (settings.scanLang !== 'auto' && settings.scanCur !== 'auto') {
      settings.scanCur = langOf(settings.scanLang).cur;
      $('#scanCur').value = settings.scanCur;
    }
    saveSettings();
  });
  $('#scanCur').addEventListener('change', (e) => { settings.scanCur = e.target.value; saveSettings(); });
  $('#btnTranslate').addEventListener('click', doTranslate);
  $$('input[name=scanMode]').forEach((r) => r.addEventListener('change', () => {
    if (scanAbort) { r.checked = false; $(`input[name=scanMode][value=${mode()}]`).checked = true; return; }
    settings.scanMode = r.value;
    saveSettings();
    applyMode();
  }));
  $('#docCur').addEventListener('change', (e) => {
    const d = docs[mode()];
    if (!d) return;
    d.currency = e.target.value;
    saveDoc(mode());
    renderDoc();
  });
  $('#btnDocClear').addEventListener('click', () => {
    docs[mode()] = null;
    saveDoc(mode());
    renderDoc();
  });
  $('#btnDocCopy').addEventListener('click', async () => {
    const d = docs[mode()];
    if (!d) return;
    const text = mode() === 'receipt' ? receiptsText(d.data, d.currency) : photoText(d.data, d.currency);
    try {
      await navigator.clipboard.writeText(text);
      toast('已複製，可以貼到記事本或訊息');
    } catch {
      toast('無法複製，請確認瀏覽器權限', true);
    }
  });
  $('#btnCancelScan').addEventListener('click', () => scanAbort?.abort());
  $('#resCur').addEventListener('change', (e) => { scan.currency = e.target.value; saveScan(); renderScan(); });
  $('#btnDiscard').addEventListener('click', () => {
    if (scan && !scan.savedTo && !confirm('翻譯結果還沒存成餐廳，確定清除？')) return;
    scan = null;
    saveScan();
    renderScan();
  });
  $('#btnSave').addEventListener('click', openSave);
  $$('input[name=saveMode]').forEach((r) => r.addEventListener('change', syncSaveMode));
  $('#dlgSave').addEventListener('close', () => { if ($('#dlgSave').returnValue === 'ok') doSave(); });

  // 餐廳
  $('#restList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rid]');
    if (!b) return;
    restId = b.dataset.rid;
    renderRest();
    window.scrollTo({ top: 0 });
  });
  $('#restDetail').addEventListener('change', onRestField);
  $('#restDetail').addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const r = restById(restId);
    if (!act || !r) return;
    if (act === 'back') { restId = null; renderRest(); }
    if (act === 'order') { settings.orderRid = r.id; go('order'); }
    if (act === 'add-item') openItem(r.id, null);
    if (act === 'edit-item') openItem(r.id, e.target.closest('[data-iid]').dataset.iid);
    if (act === 'del-rest') deleteRest(r);
  });
  $('#dlgItem').addEventListener('close', () => closeItem($('#dlgItem').returnValue));

  // 點餐
  $('#orderRest').addEventListener('change', (e) => {
    settings.orderRid = e.target.value;
    saveSettings();
    $('#orderFilter').value = '';
    renderOrder();
  });
  $('#orderFilter').addEventListener('input', applyFilter);
  $('#orderMenu').addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    const iid = e.target.closest('[data-iid]')?.dataset.iid;
    if (!iid) return;
    if (act === 'inc') changeQty(iid, 1);
    if (act === 'dec') changeQty(iid, -1);
  });
  $('#orderMenu').addEventListener('input', (e) => {
    const key = e.target.dataset.note;
    if (key) onNoteInput(key, e.target.value);
  });
  $('#orderNote').addEventListener('input', (e) => onNoteInput('__order', e.target.value));
  $('#btnClearOrder').addEventListener('click', () => {
    const r = curRest();
    if (!r || !confirm('清空這家餐廳的點餐內容？')) return;
    delete orders[r.id];
    saveOrders();
    renderOrder();
  });
  $('#btnWaiter').addEventListener('click', openWaiter);
  $('#dlgWaiter').addEventListener('close', () => { wakeLock?.release?.(); wakeLock = null; });

  // 匯率
  $('#fxCur').addEventListener('change', (e) => { settings.fxCur = e.target.value; saveSettings(); renderFx(); });
  $('#fxAmount').addEventListener('input', () => { fxLast = 'amount'; calcFx(); });
  $('#fxTwd').addEventListener('input', () => { fxLast = 'twd'; calcFx(); });
  $('#fxRefresh').addEventListener('click', () => loadRates(true));
  $('#fxCustom').addEventListener('change', (e) => {
    fx.setCustom(settings.fxCur, parseFloat(e.target.value));
    rerenderPrices();
  });
  $('#fxFee').addEventListener('change', (e) => {
    ls.set('fee', Math.max(0, parseFloat(e.target.value) || 0));
    rerenderPrices();
  });

  // 設定
  $('#setProvider').addEventListener('change', (e) => {
    readSettingsForm();
    settings.provider = e.target.value;
    saveSettings();
    fillProviderFields();
    syncKeyNotice();
  });
  $('#setKey').addEventListener('change', readSettingsForm);
  $('#setModel').addEventListener('change', (e) => {
    const custom = e.target.value === '__custom';
    $('#setModelCustomWrap').hidden = !custom;
    if (custom) $('#setModelCustom').focus();
    readSettingsForm();
  });
  $('#setModelCustom').addEventListener('change', readSettingsForm);
  $('#btnShowKey').addEventListener('click', () => {
    const k = $('#setKey');
    k.type = k.type === 'password' ? 'text' : 'password';
    $('#btnShowKey').textContent = k.type === 'password' ? '顯示' : '隱藏';
  });
  $('#btnTestKey').addEventListener('click', async () => {
    readSettingsForm();
    $('#testMsg').textContent = '測試中…';
    try {
      await testKey(ai());
      $('#testMsg').textContent = '✓ 連線成功，可以使用';
    } catch (e) {
      $('#testMsg').textContent = `✕ ${e.message}`;
    }
  });
  $('#dlgSettings').addEventListener('close', readSettingsForm);
  $('#btnExport').addEventListener('click', exportData);
  $('#inImport').addEventListener('change', (e) => { if (e.target.files[0]) importData(e.target.files[0]); e.target.value = ''; });
  $('#btnReset').addEventListener('click', async () => {
    if (!confirm('清除所有餐廳、點餐、照片與設定（含 API Key）？此動作無法復原。')) return;
    Object.keys(localStorage).filter((k) => k.startsWith('tk.')).forEach((k) => localStorage.removeItem(k));
    await photos.clear();
    location.reload();
  });

  window.addEventListener('online', () => loadRates(false));
}

// ---------- 啟動 ----------
async function init() {
  const v = self.TK_VERSION;
  if (v) {
    $('#verTag').textContent = `v${v.version}`;
    $('#verFoot').textContent = `版本 ${v.version}（${v.build}）`;
  }
  fillSelect($('#scanLang'), [['auto', '自動偵測'], ...langOptions()], settings.scanLang);
  fillSelect($('#scanCur'), [['auto', '自動判斷'], ...curOptions()], settings.scanCur);
  applyMode();
  syncKeyNotice();
  bind();
  renderScan();
  go(['scan', 'rest', 'order', 'fx'].includes(settings.tab) ? settings.tab : 'scan');

  // 還原上次未翻譯完的照片
  const saved = await photos.get('__scan');
  if (saved.length && !scanPhotos.length) {
    scanPhotos = saved.map((blob) => ({ id: uid('p'), blob, url: URL.createObjectURL(blob) }));
    renderPhotos();
  }
  loadRates(false);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

init();
