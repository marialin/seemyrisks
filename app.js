/* SeeMyRisks web app: sign-in (Supabase), paste holdings, risk report, private saved reports. */
(function () {
'use strict';
const $ = id => document.getElementById(id);
const CFG = window.SMR_CONFIG || {};
const today = () => new Date().toISOString().slice(0, 10);
const scrub = t => String(t).replace(/\bU\d{6,9}\b/g, '[account]');
let current = null, overrides = {prices: {}, betas: {}}, lastHTML = '', lastSummary = '', user = null;

const configured = CFG.supabaseUrl && !/PASTE/.test(CFG.supabaseUrl) && CFG.supabaseAnonKey && !/PASTE/.test(CFG.supabaseAnonKey);
const sb = configured && window.supabase ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;
const redirect = location.origin + location.pathname;
// Feature counts for Google Tag Manager / Analytics. Only event names – never holdings, amounts or emails.
const track = (name) => { try { (window.dataLayer = window.dataLayer || []).push({event: 'smr_' + name}); } catch (e) {} };

// ---------- analysis UI ----------
function settings() { return {valDate: ($('valDate').value || today()) + 'T00:00:00Z', driver: $('driver').value, r: (parseFloat($('rate').value) || 0) / 100}; }

function fillUnderlyings(pf) {
  const a = SMR.analyze(pf, Object.assign(settings(), {prices: overrides.prices, betas: overrides.betas}));
  const tb = $('unds'); tb.textContent = '';
  const unds = [...new Set(pf.positions.map(p => p.und).concat([a.driver]))];
  for (const u of unds) {
    const tr = document.createElement('tr');
    const held = pf.positions.some(p => p.und === u && p.kind === 'stk');
    const price = a.prices[u];
    const beta = u in overrides.betas ? overrides.betas[u] : (u in SMR.BETA ? SMR.BETA[u] : 1);
    const td1 = document.createElement('td'); td1.textContent = u; tr.appendChild(td1);
    const td2 = document.createElement('td'); const ip = document.createElement('input');
    ip.type = 'number'; ip.step = '0.01'; ip.id = 'px-' + u; ip.setAttribute('aria-label', u + ' price');
    ip.value = price > 0 ? price.toFixed(2) : ''; if (!(price > 0)) ip.className = 'req';
    ip.addEventListener('change', () => { const v = parseFloat(ip.value); if (v > 0) { overrides.prices[u] = v; ip.className = ''; } });
    td2.appendChild(ip); tr.appendChild(td2);
    const td3 = document.createElement('td'); const ib = document.createElement('input');
    ib.type = 'number'; ib.step = '0.05'; ib.id = 'beta-' + u; ib.setAttribute('aria-label', u + ' beta'); ib.value = beta;
    ib.addEventListener('change', () => { const v = parseFloat(ib.value); if (!isNaN(v)) overrides.betas[u] = v; });
    td3.appendChild(ib); tr.appendChild(td3);
    const td4 = document.createElement('td'); td4.className = 'note'; td4.textContent = held ? 'market value' : (price > 0 ? 'entered' : 'needed'); tr.appendChild(td4);
    tb.appendChild(tr);
  }
}

function parseNow() {
  const pf = SMR.parse($('paste').value);
  const n = pf.positions.length;
  if (!n) { $('posBox').hidden = true; $('parseMsg').textContent = 'No positions found yet. Copy from "Your Holdings" down to "Total Cash" and paste again.'; $('unds').textContent = ''; return null; }
  const nu = new Set(pf.positions.map(p => p.und)).size, no = pf.positions.filter(p => p.kind === 'opt').length;
  const bits = [`Found ${n} position${n > 1 ? 's' : ''} (${n - no} share${n - no === 1 ? '' : 's'}/ETF lines, ${no} option${no === 1 ? '' : 's'}) on ${nu} ticker${nu > 1 ? 's' : ''}`];
  bits.push(isNaN(pf.cash) ? 'no cash line (counted as 0)' : `cash ${SMR.full(pf.cash)}`);
  if (pf.summary.nlv) bits.push(`account value ${SMR.full(pf.summary.nlv)}`);
  if (pf.shown && pf.shown[0] < pf.shown[1]) bits.push(`screen shows ${pf.shown[0]} of ${pf.shown[1]} positions – the missing value is kept constant`);
  $('parseMsg').textContent = bits.join(' · ') + '.';
  showPositions(pf);
  return pf;
}


// ---------- read-back of every pasted position, 10 per page ----------
const PER_PAGE = 10; let posPage = 1, posPf = null;
function showPositions(pf, page) {
  if (pf !== posPf) { posPf = pf; posPage = 1; }
  if (page) posPage = page;
  const list = pf.positions, n = list.length, pages = Math.max(1, Math.ceil(n / PER_PAGE));
  posPage = Math.min(Math.max(1, posPage), pages);
  const from = (posPage - 1) * PER_PAGE;
  $('posBox').hidden = false;
  const no = list.filter(p => p.kind === 'opt').length;
  $('posCount').textContent = `Showing ${from + 1}–${Math.min(from + PER_PAGE, n)} of ${n} positions (${n - no} shares/ETFs, ${no} options).`;
  const tb = $('posRows'); tb.textContent = '';
  list.slice(from, from + PER_PAGE).forEach((p, i) => {
    const tr = document.createElement('tr');
    const type = p.kind === 'opt' ? (p.qty < 0 ? 'Sold ' : 'Bought ') + (p.right === 'P' ? 'put' : 'call') : (p.qty < 0 ? 'Short shares' : 'Shares');
    [String(from + i + 1), p.label, type, p.qty.toLocaleString('en-US'), SMR.full(p.mv)].forEach(v => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
    tb.appendChild(tr);
  });
  const pg = $('pager'); pg.textContent = '';
  if (pages > 1) {
    const btn = (label, target, cur, aria) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; if (aria) b.setAttribute('aria-label', aria); if (cur) b.setAttribute('aria-current', 'page'); if (target < 1 || target > pages) b.disabled = true; else b.onclick = () => showPositions(pf, target); pg.appendChild(b); };
    btn('‹', posPage - 1, false, 'Previous page');
    for (let k = 1; k <= pages; k++) {
      if (pages > 9 && k !== 1 && k !== pages && Math.abs(k - posPage) > 2) { if (k === 2 || k === pages - 1) { const s = document.createElement('span'); s.className = 'note'; s.textContent = '…'; pg.appendChild(s); } continue; }
      btn(String(k), k, k === posPage, 'Page ' + k);
    }
    btn('›', posPage + 1, false, 'Next page');
  }
  // reconcile: listed market values + cash vs the account value on the screen
  const listed = list.reduce((a, p) => a + p.mv, 0), cash = isNaN(pf.cash) ? 0 : pf.cash, total = listed + cash;
  const chk = $('posCheck'); chk.textContent = '';
  const line = `Positions ${SMR.full(listed)} + cash ${SMR.full(cash)} = ${SMR.full(total)}`;
  if (pf.summary.nlv) {
    const diff = pf.summary.nlv - total, small = Math.abs(diff) <= Math.max(100, pf.summary.nlv * 0.0005);
    const span = document.createElement('span'); const hidden = pf.shown && pf.shown[0] < pf.shown[1]; span.className = small ? 'ok' : hidden ? '' : 'warnTxt';
    span.textContent = small ? `${line} – matches the account value ${SMR.full(pf.summary.nlv)}. ✓`
      : `${line}; the account value is ${SMR.full(pf.summary.nlv)}, a difference of ${SMR.full(diff)}` + (pf.shown && pf.shown[0] < pf.shown[1] ? ` – that is the ${pf.shown[1] - pf.shown[0]} position${pf.shown[1] - pf.shown[0] > 1 ? 's' : ''} your IBKR screen did not show, kept at that value.` : ' – check that every position was copied.');
    chk.appendChild(span);
  } else chk.textContent = line + '. Paste the account summary too to check it against your account value.';
}

function stat(v, label, cls) { const d = document.createElement('div'); d.className = 'stat ' + (cls || ''); const b = document.createElement('b'); b.textContent = v; const s = document.createElement('span'); s.textContent = label; d.append(b, s); return d; }

function analyzeText(text, opts) { return SMR.analyze(SMR.parse(text), opts); }

function run() {
  const pf = parseNow(); if (!pf) return;
  document.querySelectorAll('#unds input[id^="px-"]').forEach(ip => { const v = parseFloat(ip.value); if (v > 0) overrides.prices[ip.id.slice(3)] = v; });
  document.querySelectorAll('#unds input[id^="beta-"]').forEach(ib => { const v = parseFloat(ib.value); if (!isNaN(v)) overrides.betas[ib.id.slice(5)] = v; });
  const a = SMR.analyze(pf, Object.assign(settings(), {prices: overrides.prices, betas: overrides.betas}));
  if (a.missing.length) { fillUnderlyings(pf); $('parseMsg').textContent = 'Enter a price for: ' + a.missing.join(', ') + ' (options on shares you do not hold need the share price).'; return; }
  current = a;
  if ($('sampleTag').hidden) track('run_check');
  const S = $('stats'); S.textContent = '';
  const t30 = a.value(-0.3) / a.nlv - 1;
  S.append(
    stat(SMR.money(a.nlv), 'Account value'),
    stat(SMR.money(a.commitment), 'Sold puts: shares you must buy', a.commitment > a.cash ? 'bad' : a.commitment ? 'good' : ''),
    stat(a.wipe != null ? `${a.driver} ${SMR.pct(a.wipe)}` : 'None', 'Fall that wipes the account out', a.wipe == null ? 'good' : a.wipe > -0.85 ? 'bad' : ''),
    stat(SMR.pct(t30), `Your account if ${a.driver} falls 30%`, t30 < -0.33 ? 'bad' : '')
  );
  const v = $('verdict');
  if (a.commitment > a.cash) { v.className = 'verdict'; v.textContent = `Your sold puts promise ${SMR.money(a.commitment)} of purchases but you hold ${SMR.money(a.cash)} in cash. If all are exercised you would borrow about ${SMR.money(a.commitment - a.cash)} – just as prices have fallen.`; }
  else if (a.commitment > 0) { v.className = 'verdict good'; v.textContent = `Your sold puts (${SMR.money(a.commitment)}) are covered by your cash (${SMR.money(a.cash)}). No borrowing is needed if they are exercised.`; }
  else { v.className = 'verdict good'; v.textContent = 'No sold puts: no promises to buy more shares in a fall.'; }
  showReport(a);
  lastSummary = summaryText(a);
  $('wa').href = 'https://wa.me/?text=' + encodeURIComponent(lastSummary);
  $('download').disabled = false; $('save').disabled = !user;
  fillUnderlyings(pf);
}

function showReport(a) {
  const d = new Date(a.val);
  lastHTML = SMR.render(a, {title: `Portfolio Risk – ${SMR.D(d)}`, subtitle: `Positions as pasted · prices as of ${SMR.D(d)} · US dollars`});
  $('repTitle').textContent = ($('sampleTag').hidden ? 'Full report – ' : 'Example report – ') + SMR.D(d);
  const f = $('frame');
  f.onload = () => { try { f.style.height = (f.contentDocument.documentElement.scrollHeight + 8) + 'px'; } catch (e) { f.style.height = '2400px'; } };
  f.srcdoc = lastHTML;
}

function summaryText(a) {
  const lines = [`SeeMyRisks check – ${SMR.D(new Date(a.val))}`, `Account value: ${SMR.money(a.nlv)}`, `Cash: ${SMR.money(a.cash)}`];
  if (a.commitment) lines.push(`Sold puts commit: ${SMR.money(a.commitment)} (${(a.commitment / a.nlv).toFixed(2)}× the account)` + (a.commitment > a.cash ? ` – about ${SMR.money(a.commitment - a.cash)} to borrow if all are exercised` : ' – covered by cash'));
  lines.push(a.wipe != null ? `Wiped out if ${a.driver} falls ${Math.round(-a.wipe * 100)}%` : `Not wiped out even if ${a.driver} falls 99%`);
  lines.push(`If ${a.driver} falls 30%: account ${SMR.pct(a.value(-0.3) / a.nlv - 1)}`);
  lines.push(`If ${a.driver} rises 20%: account ${SMR.pct(a.value(0.2) / a.nlv - 1)}`);
  lines.push('Check yours at https://seemyrisks.com (educational estimate, not advice)');
  return lines.join('\n');
}

// ---------- actions ----------
$('download').onclick = () => {
  if (!lastHTML) return;
  const name = 'SeeMyRisks_Report_' + (($('valDate').value || today()).replace(/-/g, '')) + '.html';
  const url = URL.createObjectURL(new Blob([lastHTML], {type: 'text/html'}));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  track('download_report');
  $('actMsg').textContent = 'Report downloaded as ' + name + '. Attach it in WhatsApp to send the full report.';
};
$('copy').onclick = () => {
  if (!lastSummary) return;
  (navigator.clipboard ? navigator.clipboard.writeText(lastSummary) : Promise.reject())
    .then(() => { $('actMsg').textContent = 'Summary copied – paste it into WhatsApp.'; })
    .catch(() => { $('actMsg').textContent = lastSummary; });
};
$('wa').addEventListener('click', e => { if (!lastSummary) e.preventDefault(); else track('share_whatsapp'); });
$('clear').onclick = () => { $('paste').value = ''; $('valDate').value = today(); $('sampleTag').hidden = true; overrides = {prices: {}, betas: {}}; $('unds').textContent = ''; $('parseMsg').textContent = ''; $('paste').focus(); };
$('loadSample').onclick = () => { $('paste').value = SMR_SAMPLE; $('valDate').value = '2026-11-28'; $('sampleTag').hidden = false; overrides = {prices: {}, betas: {}}; run(); };
$('run').onclick = run;
$('analyse').onclick = () => { run(); if (current && $('sampleTag').hidden) $('h-result').scrollIntoView({behavior: 'smooth', block: 'start'}); };
let deb; $('paste').addEventListener('input', () => { if (!$('sampleTag').hidden) $('valDate').value = today(); $('sampleTag').hidden = true; clearTimeout(deb); deb = setTimeout(() => { const pf = parseNow(); if (pf) fillUnderlyings(pf); }, 300); });
['driver', 'valDate', 'rate'].forEach(id => $(id).addEventListener('change', () => { if (current) run(); }));

// ---------- saved reports (private per user, enforced by row-level security) ----------
$('save').onclick = async () => {
  if (!current || !user) return;
  const a = current;
  $('save').disabled = true; $('actMsg').textContent = 'Saving…';
  const {error} = await sb.from('reports').insert({
    label: `Check of ${SMR.D(new Date(a.val))}`,
    paste: scrub($('paste').value).slice(0, 60000),
    settings: {valDate: $('valDate').value || today(), driver: $('driver').value, rate: parseFloat($('rate').value) || 0, prices: overrides.prices, betas: overrides.betas},
    nlv_text: SMR.money(a.nlv),
    wipe_text: a.wipe != null ? `wiped out at ${a.driver} ${SMR.pct(a.wipe)}` : 'no wipe-out within −99%'
  });
  $('actMsg').textContent = error ? 'Could not save right now. Please try again.' : 'Saved to your reports. Only you can see it.';
  $('save').disabled = false;
  if (!error) { track('save_report'); loadSaved(); }
};

async function loadSaved() {
  const box = $('saved');
  const {data, error} = await sb.from('reports').select('id,label,created_at,nlv_text,wipe_text').order('created_at', {ascending: false}).limit(50);
  box.textContent = '';
  const empty = t => { const p = document.createElement('p'); p.className = 'note'; p.textContent = t; box.appendChild(p); };
  if (error) return empty('Could not load your saved reports. Refresh the page to try again.');
  loadHistory();
  if (!data.length) return empty('No saved reports yet. Run a check and press "Save to my reports".');
  for (const r of data) {
    const it = document.createElement('div'); it.className = 'item';
    const info = document.createElement('div'); const t = document.createElement('span'); t.textContent = `${r.label || 'Report'} · ${r.nlv_text || ''}`;
    const s = document.createElement('small'); s.textContent = `Saved ${new Date(r.created_at).toLocaleString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'})} · ${r.wipe_text || ''}`;
    info.append(t, s);
    const btns = document.createElement('div'); btns.className = 'btns';
    const open = document.createElement('button'); open.type = 'button'; open.textContent = 'Open';
    open.onclick = async () => {
      const {data: row, error: e2} = await sb.from('reports').select('paste,settings').eq('id', r.id).single();
      if (e2 || !row) { $('actMsg').textContent = 'Could not open that report.'; return; }
      const st = row.settings || {};
      $('paste').value = row.paste || ''; $('valDate').value = st.valDate || today(); $('driver').value = st.driver || 'QQQ'; $('rate').value = st.rate != null ? st.rate : 4;
      overrides = {prices: st.prices || {}, betas: st.betas || {}}; $('sampleTag').hidden = true; run();
      $('frame').scrollIntoView({behavior: 'smooth'});
    };
    const del = document.createElement('button'); del.type = 'button'; del.textContent = 'Delete';
    del.onclick = async () => {
      if (!del.dataset.confirm) { del.dataset.confirm = '1'; del.textContent = 'Tap again to delete'; setTimeout(() => { delete del.dataset.confirm; del.textContent = 'Delete'; }, 4000); return; }
      const {error: e3} = await sb.from('reports').delete().eq('id', r.id);
      if (e3) $('actMsg').textContent = 'Could not delete that report.'; else loadSaved();
    };
    btns.append(open, del); it.append(info, btns); box.appendChild(it);
  }
}


// ---------- my history: saved reports compared over time ----------
async function loadHistory() {
  const sec = $('history');
  const {data, error} = await sb.from('reports').select('paste,settings,created_at').order('created_at', {ascending: true}).limit(60);
  if (error || !data || !data.length) { sec.hidden = true; return; }
  const pts = [];
  for (const r of data) {
    const st = r.settings || {};
    try {
      const a = SMR.analyze(SMR.parse(r.paste || ''), {valDate: (st.valDate || r.created_at.slice(0, 10)) + 'T00:00:00Z', driver: st.driver || 'QQQ', r: (st.rate || 0) / 100, prices: st.prices || {}, betas: st.betas || {}});
      if (!(a.nlv > 0)) continue;
      pts.push({date: st.valDate || r.created_at.slice(0, 10), saved: r.created_at, nlv: a.nlv, cash: a.cash, puts: a.commitment, wipe: a.wipe, driver: a.driver, qqq: a.prices.QQQ || null, spy: a.prices.SPY || null});
    } catch (e) { /* skip a report that no longer parses */ }
  }
  pts.sort((x, y) => (x.date + x.saved).localeCompare(y.date + y.saved));
  if (!pts.length) { sec.hidden = true; return; }
  sec.hidden = false;
  const f = pts[0], qBase = pts.find(p => p.qqq), sBase = pts.find(p => p.spy);
  const rows = $('histRows'); rows.textContent = '';
  const cell = (main, sub, cls) => { const td = document.createElement('td'); if (cls) td.className = cls; const b = document.createElement('span'); b.textContent = main; td.appendChild(b); if (sub) { const s = document.createElement('small'); s.textContent = sub; td.appendChild(s); } return td; };
  const chg = (v, base) => base ? SMR.pct(v / base - 1, 1) : '';
  const sh = (n, base) => base == null ? '' : (Math.round(n) - Math.round(base) >= 0 ? '+' : '−') + Math.abs(Math.round(n) - Math.round(base)).toLocaleString('en-US') + ' shares';
  pts.forEach((p, i) => {
    const tr = document.createElement('tr');
    const qs = p.qqq ? p.nlv / p.qqq : null, ss = p.spy ? p.nlv / p.spy : null;
    tr.append(
      cell(SMR.D(new Date(p.date + 'T00:00:00Z'))),
      cell(SMR.money(p.nlv), i ? chg(p.nlv, f.nlv) : 'start'),
      cell(p.qqq ? SMR.px(p.qqq) : '–', p.qqq && qBase && p !== qBase ? chg(p.qqq, qBase.qqq) : ''),
      cell(qs ? Math.round(qs).toLocaleString('en-US') : '–', qs && qBase && p !== qBase ? sh(qs, qBase.nlv / qBase.qqq) : ''),
      cell(p.spy ? SMR.px(p.spy) : '–', p.spy && sBase && p !== sBase ? chg(p.spy, sBase.spy) : ''),
      cell(ss ? Math.round(ss).toLocaleString('en-US') : '–', ss && sBase && p !== sBase ? sh(ss, sBase.nlv / sBase.spy) : ''),
      cell(SMR.money(p.cash)),
      cell(p.puts ? SMR.money(p.puts) : '–', p.puts ? (p.puts / p.nlv).toFixed(2) + '× account' : ''),
      cell(p.wipe != null ? `${p.driver} ${SMR.pct(p.wipe)}` : 'none', '', p.wipe != null && p.wipe > -0.85 ? 'neg' : '')
    );
    rows.appendChild(tr);
  });
  const l = pts[pts.length - 1];
  let note = 'Prices are those in each saved report. Save a report on different days to build this history.';
  if (pts.length > 1 && qBase && l.qqq && l !== qBase) {
    const qq = l.qqq / qBase.qqq - 1, acc = l.nlv / qBase.nlv - 1, dShares = Math.round(l.nlv / l.qqq) - Math.round(qBase.nlv / qBase.qqq);
    note = `From ${SMR.D(new Date(qBase.date + 'T00:00:00Z'))} to ${SMR.D(new Date(l.date + 'T00:00:00Z'))}: QQQ ${SMR.pct(qq, 1)}, your account ${SMR.pct(acc, 1)} – worth ${Math.abs(dShares).toLocaleString('en-US')} ${dShares < 0 ? 'fewer' : 'more'} QQQ shares than at the start. Deposits or withdrawals in between also change these numbers. ` + note;
  }
  $('histNote').textContent = note;
  drawHistory(pts, qBase);
}

function drawHistory(pts, qBase) {
  const box = $('histChart'); box.textContent = '';
  if (pts.length < 2) return;
  const W = 760, H = 260, L = 70, R = 16, T = 14, B = 36;
  const t = p => Date.parse(p.date + 'T00:00:00Z');
  const t0 = t(pts[0]), t1 = Math.max(t(pts[pts.length - 1]), t0 + 864e5);
  const bench = qBase ? pts.map(p => p.qqq && t(p) >= t(qBase) ? qBase.nlv * p.qqq / qBase.qqq : null) : pts.map(() => null);
  const vals = pts.map(p => p.nlv).concat(bench.filter(v => v != null));
  let y0 = Math.min(...vals), y1 = Math.max(...vals); const pad = (y1 - y0) * 0.15 || y1 * 0.05; y0 -= pad; y1 += pad;
  const X = v => L + (v - t0) / (t1 - t0) * (W - L - R), Y = v => T + (y1 - v) / (y1 - y0) * (H - T - B);
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'Account value over time compared with QQQ');
  const el = (n, a, txt) => { const e = document.createElementNS(ns, n); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; svg.appendChild(e); return e; };
  for (let i = 0; i <= 4; i++) { const v = y0 + (y1 - y0) * i / 4; el('line', {x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: 'var(--rule)'}); el('text', {x: L - 8, y: Y(v) + 4, 'text-anchor': 'end'}, SMR.money(v)); }
  const ticks = pts.length <= 6 ? pts : [pts[0], pts[Math.floor(pts.length / 2)], pts[pts.length - 1]];
  ticks.forEach((p, i) => el('text', {x: X(t(p)), y: H - 12, 'text-anchor': i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'}, new Date(p.date + 'T00:00:00Z').toLocaleDateString('en-GB', {day: 'numeric', month: 'short', timeZone: 'UTC'})));
  const line = (arr, color) => { const d = arr.map((v, i) => v == null ? null : [X(t(pts[i])), Y(v)]).filter(Boolean); if (d.length < 2) return; el('path', {d: 'M' + d.map(q => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join('L'), fill: 'none', stroke: color, 'stroke-width': 2.5}); d.forEach(q => el('circle', {cx: q[0], cy: q[1], r: 3.5, fill: color})); };
  line(bench, 'var(--accent)');
  line(pts.map(p => p.nlv), 'var(--danger)');
  box.appendChild(svg);
}

$('wipeData').onclick = async () => {
  const b = $('wipeData');
  if (!b.dataset.confirm) { b.dataset.confirm = '1'; b.textContent = 'Tap again: this deletes your account and every saved report'; setTimeout(() => { delete b.dataset.confirm; b.textContent = 'Delete my account and all my reports'; }, 6000); return; }
  $('wipeMsg').textContent = 'Deleting…';
  const {error} = await sb.rpc('delete_my_account');
  if (error) { $('wipeMsg').textContent = 'Could not delete your account. Please email the address in the privacy policy.'; return; }
  await sb.auth.signOut();
  $('wipeMsg').textContent = 'Your account and reports have been deleted.';
};

// ---------- sign-in ----------
function setUser(u) {
  user = u;
  $('signin').hidden = !!u; $('tool').hidden = !u; $('who').hidden = !u; if (!u) $('history').hidden = true;
  $('whoEmail').textContent = u ? 'Signed in as ' + (u.email || '') : '';
  if (u) { $('save').disabled = !current; loadSaved(); }
}
$('signinForm').addEventListener('submit', async e => {
  e.preventDefault();
  const email = $('email').value.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) { $('signinMsg').textContent = 'Enter a valid email address.'; return; }
  if (!sb) { $('signinMsg').textContent = 'Sign-in is not set up yet (config.js needs the Supabase details).'; return; }
  $('sendLink').disabled = true; $('signinMsg').textContent = 'Sending…';
  const {error} = await sb.auth.signInWithOtp({email, options: {emailRedirectTo: redirect}});
  $('sendLink').disabled = false;
  if (!error) track('request_signin');
  $('signinMsg').textContent = error ? 'Could not send the link: ' + error.message : `Check ${email} and tap the sign-in link. You can close this tab.`;
});
if (CFG.google) {
  $('google').hidden = false;
  $('google').onclick = () => sb && sb.auth.signInWithOAuth({provider: 'google', options: {redirectTo: redirect}});
}
$('signout').onclick = async () => { await sb.auth.signOut(); };

// ---------- start: example report for everyone, tool after sign-in ----------
$('valDate').value = '2026-11-28';
$('paste').value = SMR_SAMPLE; $('sampleTag').hidden = false;
run();
if (sb) {
  sb.auth.getSession().then(({data}) => setUser(data.session ? data.session.user : null));
  sb.auth.onAuthStateChange((_e, session) => setUser(session ? session.user : null));
} else {
  setUser(null);
  $('signinMsg').textContent = 'Sign-in is not set up yet: add the Supabase project URL and anon key to config.js.';
}
})();
