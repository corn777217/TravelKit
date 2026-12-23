// 收據、一般照片的翻譯結果畫面與複製文字
import { esc } from './ui.js';
import { fmtMoney } from './data.js';
import { toTWD } from './rates.js';

const money = (v, cur) => (v == null ? '' : fmtMoney(v, cur));
const twd = (v, cur) => {
  const t = v == null ? null : toTWD(v, cur);
  return t == null ? '' : `≈ ${fmtMoney(t, 'TWD')}`;
};

// 品項加總與收據上的小計／合計比對（只比對收據上有印的數字）
export function receiptCheck(r) {
  const amounts = r.items.map((it) => it.amount).filter((v) => v != null);
  if (!amounts.length) return null;
  const sum = amounts.reduce((a, b) => a + b, 0);
  let base = null;
  let label = '';
  if (r.subtotal != null) { base = r.subtotal; label = '小計'; }
  else if (r.total != null && !r.service_charge && (r.tax_included || !r.tax)) { base = r.total; label = '合計'; }
  if (base == null) return null;
  const diff = sum - base;
  if (Math.abs(diff) <= Math.max(1, Math.abs(base) * 0.005)) return null;
  return { sum, base, label, diff };
}

function receiptCard(r, cur, idx, count) {
  const name = r.store_name_zh || r.store_name || '（未辨識出店名）';
  const items = r.items.map((it) => {
    const qty = it.qty != null && (it.qty !== 1 || it.unit_price != null)
      ? `${it.qty}${it.unit_price != null ? ` × ${esc(money(it.unit_price, cur))}` : ''}` : '';
    return `<div class="rc-row${it.amount < 0 ? ' minus' : ''}">
      <div class="rc-name">
        <div class="mi-name">${esc(it.name_zh || it.name_original)}</div>
        ${it.name_original && it.name_original !== it.name_zh ? `<div class="mi-orig">${esc(it.name_original)}</div>` : ''}
        ${it.note_zh ? `<div class="tags"><span class="tag">${esc(it.note_zh)}</span></div>` : ''}
      </div>
      <div class="rc-qty">${qty}</div>
      <div class="rc-amt"><div class="p">${esc(money(it.amount, cur))}</div><div class="t">${esc(twd(it.amount, cur))}</div></div>
    </div>`;
  }).join('');
  const sumRow = (label, v, extra = '') => (v == null ? '' : `<div class="rc-sum-row"><span>${label}${extra}</span><span>${esc(money(v, cur))}</span></div>`);
  const chk = receiptCheck(r);
  return `<section class="card receipt">
    <div class="rc-head">
      <div class="grow">
        ${count > 1 ? `<div class="hint">收據 ${idx + 1}／${count}</div>` : ''}
        <h2>${esc(name)}</h2>
        ${r.store_name && r.store_name !== name ? `<div class="mi-orig">${esc(r.store_name)}</div>` : ''}
      </div>
      <div class="hint rc-date">${esc([r.date, r.time].filter(Boolean).join(' '))}</div>
    </div>
    ${r.tax_free ? '<div class="tags"><span class="tag">免稅購物</span></div>' : ''}
    <div class="rc-items">${items || '<p class="hint">沒有辨識出品項。</p>'}</div>
    <div class="rc-sum">
      ${sumRow('小計', r.subtotal)}
      ${sumRow('折扣', r.discount != null ? -Math.abs(r.discount) : null)}
      ${sumRow('服務費', r.service_charge)}
      ${sumRow(r.tax_included ? '稅（已含在價格內）' : '稅', r.tax)}
      ${r.total != null ? `<div class="rc-total"><span>合計</span><span>${esc(money(r.total, cur))}<small>${esc(twd(r.total, cur))}</small></span></div>` : ''}
    </div>
    ${r.tax_note_zh ? `<p class="hint">${esc(r.tax_note_zh)}</p>` : ''}
    ${r.payment_zh ? `<p class="rc-pay">付款：${esc(r.payment_zh)}</p>` : ''}
    ${chk ? `<p class="err-box">品項加總 ${esc(money(chk.sum, cur))} 與收據${chk.label} ${esc(money(chk.base, cur))} 不一致（差 ${esc(money(Math.abs(chk.diff), cur))}），可能有漏辨識或收據有誤，請對照收據。</p>` : ''}
    ${r.notes_zh ? `<p class="notes">${esc(r.notes_zh)}</p>` : ''}
  </section>`;
}

export function receiptsHTML(data, cur) {
  const list = data.receipts || [];
  if (!list.length) return '<div class="empty"><p>沒有辨識出收據。</p></div>';
  return list.map((r, i) => receiptCard(r, cur, i, list.length)).join('')
    + '<p class="hint center">AI 辨識的數字可能有誤，金額請以收據為準。</p>';
}

export function receiptsText(data, cur) {
  return (data.receipts || []).map((r) => {
    const lines = [`【${r.store_name_zh || r.store_name || '收據'}】${[r.date, r.time].filter(Boolean).join(' ')}`];
    if (r.store_name && r.store_name_zh && r.store_name !== r.store_name_zh) lines.push(r.store_name);
    for (const it of r.items) {
      const q = it.qty != null && it.qty !== 1 ? ` ×${it.qty}` : '';
      lines.push(`- ${it.name_zh || it.name_original}${q}　${money(it.amount, cur)}${it.note_zh ? `（${it.note_zh}）` : ''}`);
    }
    if (r.tax != null) lines.push(`稅${r.tax_included ? '（內含）' : ''}：${money(r.tax, cur)}`);
    if (r.total != null) lines.push(`合計：${money(r.total, cur)} ${twd(r.total, cur)}`);
    if (r.payment_zh) lines.push(`付款：${r.payment_zh}`);
    if (r.notes_zh) lines.push(r.notes_zh);
    return lines.join('\n');
  }).join('\n\n');
}

export function photoHTML(data, cur) {
  const hl = (data.highlights || []).map((h) => `<li class="hl-${h.level === 'warning' ? 'warn' : 'info'}">${esc(h.text_zh)}</li>`).join('');
  const prices = (data.prices || []).map((p) => `<div class="rc-sum-row"><span>${esc(p.label_zh)}</span><span>${esc(money(p.amount, cur) || '—')} <small class="hint">${esc(twd(p.amount, cur))}</small></span></div>`).join('');
  const blocks = (data.blocks || []).map((b) => `<div class="mi blk">
      <div class="mi-main"><div class="blk-zh">${esc(b.translation_zh)}</div><div class="mi-orig">${esc(b.original)}</div></div>
    </div>`).join('');
  return `<section class="card">
      ${data.summary_zh ? `<p class="summary">${esc(data.summary_zh)}</p>` : ''}
      ${hl ? `<ul class="hl">${hl}</ul>` : ''}
      ${prices ? `<div class="rc-sum">${prices}</div>` : ''}
    </section>
    ${blocks ? `<h3 class="cat">全文翻譯</h3><div class="menu">${blocks}</div>` : ''}`;
}

export function photoText(data, cur) {
  const out = [];
  if (data.summary_zh) out.push(data.summary_zh);
  for (const h of data.highlights || []) out.push(`${h.level === 'warning' ? '⚠' : '・'} ${h.text_zh}`);
  for (const p of data.prices || []) out.push(`${p.label_zh}：${money(p.amount, cur)} ${twd(p.amount, cur)}`);
  if ((data.blocks || []).length) {
    out.push('');
    for (const b of data.blocks) out.push(`${b.translation_zh}\n（${b.original}）`);
  }
  return out.join('\n');
}
